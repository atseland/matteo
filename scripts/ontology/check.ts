/**
 * Validate the ontology in ontology/<subject>/ and, when the content is
 * present locally, every unit id and every annotation against it.
 *
 *   npm run ontology:check
 *   npm run ontology:check -- --explain udir-r1-v24#del-1/oppgave-4/b
 *   npm run ontology:check -- --stamp <unit id>...   approve these annotations: record their fingerprints
 *   npm run ontology:check -- --dangling             units that point at something the text has lost
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse, parseDocument } from "yaml";
import { approvalFingerprint, prerequisites, validateOntology } from "../../src/lib/ontology/graph";
import { type Annotation, AnnotationsFile, GoalsFile, NodesFile, SourcesFile } from "../../src/lib/ontology/schema";
import { contentDirs, loadCorpus } from "../../src/lib/ontology/corpus";
import { annotatable, withContext, type Unit } from "../../src/lib/ontology/segment";
import { ROOT } from "../env";

const SUBJECT = "r1";
const DIR = path.join(ROOT, "ontology", SUBJECT);
const ANNOTATIONS = path.join(DIR, "annotations.yaml");
const CONTENT_DIRS = contentDirs(ROOT, SUBJECT);

async function load<T>(file: string, schema: { parse: (data: unknown) => T }): Promise<T> {
  return schema.parse(parse(await readFile(path.join(DIR, file), "utf8")));
}

/** Record fingerprints for exactly the units the teacher has reviewed. Every other annotation keeps its fingerprint. */
async function stamp(ids: string[], annotations: Annotation[], units: Map<string, Unit>) {
  const doc = parseDocument(await readFile(ANNOTATIONS, "utf8"));
  const list = doc.get("annotations") as { items: { get(k: string): unknown; set(k: string, v: unknown): void }[] };
  const wanted = new Set(ids);
  for (const item of list.items) {
    const id = String(item.get("unit"));
    if (!wanted.delete(id)) continue;
    const annotation = annotations.find((a) => a.unit === id)!;
    item.set("fingerprint", approvalFingerprint(annotation, units.get(id)!, units));
  }
  if (wanted.size) throw new Error(`no annotation for: ${[...wanted].join(", ")}`);
  await writeFile(ANNOTATIONS, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
  console.log(`Approved ${ids.length} annotations.`);
}

/** The unit ids after `--stamp`, up to the next flag. */
function stampIds(): string[] | null {
  const at = process.argv.indexOf("--stamp");
  if (at === -1) return null;
  const ids: string[] = [];
  for (const arg of process.argv.slice(at + 1)) {
    if (arg.startsWith("--")) break;
    ids.push(arg);
  }
  return ids;
}

async function main() {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { nodes, planned } = await load("nodes.yaml", NodesFile);
  const { goals } = await load("goals.yaml", GoalsFile);
  const { annotations } = await load("annotations.yaml", AnnotationsFile);
  const { exclude } = await load("sources.yaml", SourcesFile);
  const corpus = await loadCorpus(CONTENT_DIRS, new Map(exclude.map((e) => [e.doc, e.reason])));
  const units = corpus?.units ?? null;
  errors.push(...(corpus?.errors ?? []));
  warnings.push(...(corpus?.warnings ?? []));
  const toStamp = stampIds();

  errors.push(...validateOntology({ nodes, goals, annotations, planned }, units ? new Set(units.keys()) : undefined));
  if (units) {
    for (const a of annotations) {
      const unit = units.get(a.unit);
      if (!unit) continue;
      const problem = annotatable(unit, units);
      if (problem) errors.push(`${a.unit}: can't be annotated: it ${problem}`);
      // The units being approved now are allowed to differ: that is what approving them records.
      if (a.fingerprint && a.fingerprint !== approvalFingerprint(a, unit, units) && !toStamp?.includes(a.unit))
        errors.push(`${a.unit}: the content or the annotation changed after approval; review it, then --stamp ${a.unit}`);
    }
  }

  if (toStamp) {
    if (!units) throw new Error("the content isn't here, so there is nothing to approve against");
    if (!toStamp.length) {
      console.error("Name the units you have reviewed: --stamp <unit id>...");
      process.exit(1);
    }
    if (errors.length) {
      console.error(`Nothing approved: fix these first.\n${errors.map((e) => `  ${e}`).join("\n")}`);
      process.exit(1);
    }
    await stamp(toStamp, annotations, units);
    return;
  }

  const kinds = Object.entries(Object.groupBy(nodes, (n) => n.kind)).map(([k, v]) => `${v?.length} ${k}`);
  const unstamped = annotations.filter((a) => !a.fingerprint).length;
  console.log(
    `${nodes.length} nodes (${kinds.join(", ")}), ${planned.length} planned, ${goals.length} goals, ${annotations.length} annotations`
  );
  if (units) console.log(`${units.size} units in the content; ${unstamped} annotations not yet approved (no fingerprint)`);
  else console.log("Content not found locally: unit ids not checked.");
  for (const w of warnings) console.log(`warning: ${w}`);
  if (units) {
    const dangling = [...units.values()].filter((u) => u.dangling?.length && !annotatable(u, units));
    const linked = [...units.values()].filter((u) => u.refers?.length && !annotatable(u, units)).length;
    console.log(`${linked} units linked to what they refer to; ${dangling.length} point at something the text has lost`);
    if (process.argv.includes("--dangling")) for (const u of dangling) console.log(`  ${u.id}: ${u.dangling!.join(", ")}`);
  }

  const explain = process.argv.indexOf("--explain");
  if (explain !== -1) {
    const id = process.argv[explain + 1];
    const a = annotations.find((x) => x.unit === id);
    if (!a) throw new Error(`no annotation for ${id}`);
    const label = (n: string) => nodes.find((x) => x.id === n)?.label ?? n;
    const unit = units?.get(id);
    if (unit && units) {
      const { text, focus } = withContext(unit, units);
      console.log(`\n${text}\n${focus !== text ? `\n(the subtask: ${focus.split("\n")[0]})\n` : ""}`);
      if (unit.refers?.length) console.log(`refers:  ${unit.refers.join(", ")}`);
      if (unit.dangling?.length) console.log(`missing: ${unit.dangling.join(", ")} (not in the text)`);
    }
    console.log(`targets: ${a.targets.map(label).join(", ")}`);
    console.log(`uses:    ${a.uses.map(label).join(", ")}`);
    console.log(`errors:  ${a.misconceptions.map(label).join(", ")}`);
    const below = prerequisites(nodes, [...a.targets, ...a.uses]);
    console.log(`below:   ${below.map((n) => `${n.label} (${n.course})`).join(", ")}`);
  }

  if (errors.length) {
    console.error(`\n${errors.length} errors:\n${errors.map((e) => `  ${e}`).join("\n")}`);
    process.exit(1);
  }
  console.log("OK");
}

await main();
