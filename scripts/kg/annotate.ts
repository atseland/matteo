/**
 * Propose annotations for the units that have none: which concepts each unit targets, uses on the way, and which
 * typical errors it can provoke. Candidates come from the graph (embedding similarity and names found in the text,
 * plus what those build on); the annotation model picks among them. Results are drafts: no fingerprint, so the
 * teacher reviews a sample and approves with `npm run ontology:check -- --stamp`.
 *
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run kg:annotate -- --limit 20
 *   ... npm run kg:annotate                 all units without an annotation
 *   ... npm run kg:annotate -- --doc ndla-32147
 *   ... npm run kg:annotate -- --redo-poor   again for the drafts marked as a poor fit (after adding nodes)
 *
 * Progress is journaled (data/cache/annotate.jsonl), so an interrupted run continues where it stopped. The journal
 * is merged into ontology/<subject>/annotations.yaml at the end of every run.
 */
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";
import { ROOT } from "../env";
import { fold, nodeEmbeddingText, roleOf, unitEmbeddingText, unitTitle } from "../../src/lib/kg/build";
import { loadOntology } from "../../src/lib/ontology/load";
import type { Annotation, Node } from "../../src/lib/ontology/schema";
import { annotatable, withContext, type Unit } from "../../src/lib/ontology/segment";
import { complete } from "../../src/lib/opper";
import { ANNOTATION_MODEL, embeddingModel } from "../../src/lib/rag/models";
import { embedCached } from "./embeddings";

const SUBJECT = "r1";
const JOURNAL = path.join(ROOT, "data/cache/annotate.jsonl");
const CONCURRENCY = 8;
const CONTEXT_CHARS = 5000;

const Answer = z.object({
  targets: z.array(z.string()).min(1),
  uses: z.array(z.string()).default([]),
  misconceptions: z.array(z.string()).default([]),
  /** "poor" when no candidate really fits: a sign that a node is missing. */
  fit: z.enum(["good", "poor"]).default("good"),
});

type Entry = { unit: string; role: Annotation["role"]; targets: string[]; uses: string[]; misconceptions: string[]; fit: string };

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
};

const SYSTEM = `You annotate Norwegian upper secondary mathematics content (R1) with nodes from a concept graph, so a tutor can find it and so it can tell which concept a stuck student is really stuck on.

You get one unit (a theory section, a worked example, an exercise or an exam task) with the context a student sees with it, and a list of candidate nodes. Choose only from the candidates, by id.

- targets: the 1 to 3 concepts, rules or methods the unit is about: what it teaches, or what a student practises by solving it. For a task, what is actually tested, not every topic in the text. Prefer the most specific node that fits (the chain rule rather than derivation in general).
- uses: 0 to 4 nodes the unit needs on the way without being its point, where a student who can't do the unit is often really stuck. Never repeat a target.
- misconceptions: 0 to 2 typical errors that would show as a concrete step in a student's work on this unit, or that the unit itself addresses. Leave it empty unless one clearly applies.
- fit: "poor" if no candidate is a good target, so a teacher can add the missing node; otherwise "good".

Answer with JSON only: {"targets": [...], "uses": [...], "misconceptions": [...], "fit": "good"}`;

const EXAMPLES = `Example 1. Unit: an exercise, "Deriver $f(x) = \\frac{2x^2}{(3x-2)^2}$". Answer: {"targets": ["quotient-rule", "chain-rule"], "uses": ["power-rule"], "misconceptions": ["chain-rule-missing-inner"], "fit": "good"}

Example 2. Unit: an exam task, "Løs likningen $(\\ln x)^2 - \\ln x = 6$". Answer: {"targets": ["logarithmic-equation"], "uses": ["substitution", "quadratic-equation", "natural-logarithm"], "misconceptions": ["substitution-not-reversed", "negative-log-rejected"], "fit": "good"}`;

function prompt(unit: Unit, units: Map<string, Unit>, title: string, candidates: Node[]): string {
  const { text, focus } = withContext(unit, units);
  const shown =
    text === focus
      ? focus
      : `${text.replace(focus, `<<<THE UNIT>>>\n${focus}\n<<<END OF THE UNIT>>>`)}`;
  const list = candidates
    .map((n) => `${n.id} | ${n.kind} | ${n.label}${n.summary ? ` — ${n.summary.slice(0, 160)}` : ""}`)
    .join("\n");
  return `${EXAMPLES}

Now this unit. It is ${roleOf(unit) === "explains" ? "theory" : `a ${roleOf(unit)}`}, from "${title}".

${shown.slice(0, CONTEXT_CHARS)}

Candidate nodes (id | kind | label — summary):
${list}`;
}

function parseAnswer(text: string): z.infer<typeof Answer> | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    return Answer.parse(JSON.parse(json));
  } catch {
    return null;
  }
}

async function readJournal(): Promise<Map<string, Entry>> {
  const done = new Map<string, Entry>();
  if (!existsSync(JOURNAL)) return done;
  for (const line of (await readFile(JOURNAL, "utf8")).split("\n")) if (line) {
    const entry = JSON.parse(line) as Entry;
    done.set(entry.unit, entry);
  }
  return done;
}

/** Take the unapproved annotations of `units` out of annotations.yaml, so they can be made again. */
async function dropDrafts(file: string, units: Set<string>) {
  const doc = parseDocument(await readFile(file, "utf8"));
  const list = doc.get("annotations") as { items: { get(k: string): unknown }[] };
  list.items = list.items.filter((item) => !(units.has(String(item.get("unit"))) && !item.get("fingerprint")));
  await writeFile(file, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
}

/**
 * Add journaled annotations that aren't in annotations.yaml yet, keeping the file's comments and order. Drafts from
 * the journal for units that can no longer be annotated (the exclusion rules changed) are taken out; approved or
 * hand-written annotations are left for `ontology:check` to report.
 */
async function merge(file: string, entries: Entry[], stillAnnotatable: (unit: string) => boolean) {
  const doc = parseDocument(await readFile(file, "utf8"));
  const list = doc.get("annotations") as {
    items: { get(k: string): unknown }[];
    add(v: unknown): void;
  };
  const drafted = new Set(entries.map((e) => e.unit));
  const before = list.items.length;
  list.items = list.items.filter((item) => {
    const unit = String(item.get("unit"));
    return !(drafted.has(unit) && !item.get("fingerprint") && !stillAnnotatable(unit));
  });
  const removed = before - list.items.length;
  const present = new Set(list.items.map((i) => String(i.get("unit"))));
  let added = 0;
  for (const e of entries.sort((a, b) => a.unit.localeCompare(b.unit))) {
    if (present.has(e.unit) || !stillAnnotatable(e.unit)) continue;
    const item = doc.createNode({
      unit: e.unit,
      role: e.role,
      targets: e.targets,
      ...(e.uses.length ? { uses: e.uses } : {}),
      ...(e.misconceptions.length ? { misconceptions: e.misconceptions } : {}),
    });
    // Flow style for the lists, as in the hand-written entries.
    for (const key of ["targets", "uses", "misconceptions"]) {
      const seq = (item as { get(k: string, keep: boolean): { flow?: boolean } | undefined }).get(key, true);
      if (seq) seq.flow = true;
    }
    if (e.fit === "poor") (item as { commentBefore?: string }).commentBefore = " poor fit: a node may be missing";
    list.add(item);
    added++;
  }
  await writeFile(file, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
  return { added, removed };
}

async function main() {
  const ontology = await loadOntology(ROOT, SUBJECT);
  const corpus = ontology.corpus;
  if (!corpus) throw new Error("the content isn't here");
  const nodes = ontology.nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const learnable = nodes.filter((n) => n.kind !== "topic" && n.kind !== "misconception");
  const annotated = new Set(ontology.annotations.map((a) => a.unit));
  const journal = await readJournal();

  // --redo-poor: annotate again the drafts the model marked as a poor fit, e.g. after nodes were added.
  if (process.argv.includes("--redo-poor")) {
    const approved = new Set(ontology.annotations.filter((a) => a.fingerprint).map((a) => a.unit));
    const redo = new Set([...journal.values()].filter((e) => e.fit === "poor" && !approved.has(e.unit)).map((e) => e.unit));
    for (const unit of redo) {
      journal.delete(unit);
      annotated.delete(unit);
    }
    await writeFile(JOURNAL, [...journal.values()].map((e) => `${JSON.stringify(e)}\n`).join(""));
    await dropDrafts(path.join(ontology.dir, "annotations.yaml"), redo);
    console.log(`Annotating ${redo.size} poor fits again`);
  }

  const only = arg("--doc");
  const todo = [...corpus.units.values()].filter(
    (u) =>
      !annotatable(u, corpus.units) &&
      !annotated.has(u.id) &&
      !journal.has(u.id) &&
      (!only || u.id.startsWith(`${only}#`))
  );
  const limit = Number(arg("--limit") ?? todo.length);
  const batch = todo.slice(0, limit);
  console.log(`${todo.length} units without an annotation; annotating ${batch.length}`);

  // Candidates by meaning: the unit's embedding against the nodes', with the model retrieval uses.
  const model = embeddingModel();
  const unitVectors = await embedCached(
    model.id,
    batch.map((u) => unitEmbeddingText(u, corpus.units, corpus.docs.get(u.id.split("#")[0])))
  );
  const nodeVectors = new Map(
    (await embedCached(model.id, learnable.map(nodeEmbeddingText))).map((v, i) => [learnable[i].id, v])
  );
  // Candidates by name: a label or alias of four letters or more found in the text.
  const names = learnable.flatMap((n) =>
    [n.label, ...n.aliases].map(fold).filter((s) => s.length >= 4).map((name) => ({ id: n.id, name }))
  );

  const candidatesFor = (unit: Unit, vector: number[]): Node[] => {
    const text = fold(withContext(unit, corpus.units).text);
    const ids = new Set<string>();
    for (const { id, name } of names) if (text.includes(name)) ids.add(id);
    const close = learnable
      .map((n) => ({ id: n.id, score: cosine(vector, nodeVectors.get(n.id)!) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 14);
    for (const c of close) ids.add(c.id);
    // What the candidates build on (possible "uses"), and the errors about them.
    for (const id of [...ids]) for (const req of byId.get(id)?.requires ?? []) ids.add(req);
    for (const m of nodes) if (m.kind === "misconception" && m.about.some((a) => ids.has(a))) ids.add(m.id);
    return [...ids].map((id) => byId.get(id)!).slice(0, 45);
  };

  await mkdir(path.dirname(JOURNAL), { recursive: true });
  let cost = 0;
  let done = 0;
  let failed = 0;
  const queue = batch.map((unit, i) => ({ unit, vector: unitVectors[i] }));
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { unit, vector } = job;
      const candidates = candidatesFor(unit, vector);
      const allowed = new Set(candidates.map((c) => c.id));
      const title = unitTitle(unit, corpus.docs.get(unit.id.split("#")[0]));
      let answer: z.infer<typeof Answer> | null = null;
      for (let attempt = 0; attempt < 2 && !answer; attempt++) {
        try {
          const result = await complete(
            ANNOTATION_MODEL,
            [
              { role: "system", content: SYSTEM },
              { role: "user", content: prompt(unit, corpus.units, title, candidates) },
            ],
            { maxTokens: 3000, temperature: 0 }
          );
          cost += result.cost;
          answer = parseAnswer(result.text);
          if (!answer)
            console.error(`  ${unit.id}: unreadable answer (${result.finishReason}): ${result.text.slice(0, 160)}`);
        } catch (error) {
          console.error(`  ${unit.id}: ${error instanceof Error ? error.message : error}`);
        }
      }
      // Keep only ids from the candidate list, of the right kind, with no target repeated as a use.
      const keep = (ids: string[], misconception: boolean) =>
        [...new Set(ids)].filter((id) => allowed.has(id) && (byId.get(id)!.kind === "misconception") === misconception);
      const targets = answer ? keep(answer.targets, false).slice(0, 3) : [];
      if (!answer || !targets.length) {
        failed++;
        continue;
      }
      const entry: Entry = {
        unit: unit.id,
        role: roleOf(unit),
        targets,
        uses: keep(answer.uses, false).filter((id) => !targets.includes(id)).slice(0, 4),
        misconceptions: keep(answer.misconceptions, true).slice(0, 2),
        fit: answer.fit,
      };
      await appendFile(JOURNAL, `${JSON.stringify(entry)}\n`);
      journal.set(unit.id, entry);
      done++;
      if (done % 50 === 0) console.log(`  ${done}/${batch.length}, $${cost.toFixed(3)}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const { added, removed } = await merge(path.join(ontology.dir, "annotations.yaml"), [...journal.values()], (id) => {
    const unit = corpus.units.get(id);
    return unit !== undefined && annotatable(unit, corpus.units) === null;
  });
  const poor = [...journal.values()].filter((e) => e.fit === "poor").length;
  console.log(
    `Annotated ${done} units ($${cost.toFixed(3)}), ${failed} failed. Added ${added} to annotations.yaml` +
      `${removed ? `, took out ${removed} drafts for units no longer annotated` : ""}; ${poor} marked as a poor fit.`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
