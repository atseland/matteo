/**
 * Load every unit of a subject's local content, the way the check and the
 * annotation pipeline both need it: one map by id, duplicates caught, and
 * NDLA's copies of exams we have from Udir marked so they are annotated once,
 * and references between units linked (see references.ts).
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { linkReferences } from "./references";
import { overlap, parseSolutionDocument } from "./solutions";
import { segmentDocument, UNIT_ID, type SegmentedDocument, type Unit } from "./segment";

/** A document's details, without its units. */
export type DocInfo = Omit<SegmentedDocument, "units" | "orphanSolutions">;

export type Corpus = {
  units: Map<string, Unit>;
  docs: Map<string, DocInfo>;
  /** Problems that make an annotation unreliable: duplicate or malformed ids. */
  errors: string[];
  /** Things to look at, such as answers that couldn't be filed under any task. */
  warnings: string[];
};

export function contentDirs(root: string, subject: string): string[] {
  return [
    path.join(root, "data/ndla", subject, "content/articles"),
    path.join(root, "data/ndla", subject, "content/files"),
    path.join(root, "data/exams", `${subject}-lk20`, "content"),
  ];
}

/**
 * Null when none of the content directories exist (the content is gitignored and local). `exclude` maps document ids
 * to why they aren't teaching material (the subject's sources.yaml).
 */
export async function loadCorpus(dirs: string[], exclude = new Map<string, string>()): Promise<Corpus | null> {
  const present = dirs.filter((dir) => existsSync(dir));
  if (!present.length) return null;
  const docs: SegmentedDocument[] = [];
  /** Solution files' text, parsed separately (attachSolutions). */
  const solutionFiles = new Map<string, string>();
  for (const dir of present) {
    for (const file of (await readdir(dir)).sort()) {
      if (!file.endsWith(".md")) continue;
      const md = await readFile(path.join(dir, file), "utf8");
      const doc = segmentDocument(md);
      docs.push(doc);
      if (doc.type === "Eksamensløsning") solutionFiles.set(doc.id, md.replace(/^---\n[\s\S]*?\n---\n?/, ""));
    }
  }

  // An exam sitting can come both as our own transcription from Udir and as NDLA's file. The Udir one is the source
  // the rest of the project uses (figures, CAS-checked solutions), so NDLA's copy is kept out of annotation.
  const udirBySitting = new Map(docs.filter((d) => d.id.startsWith("udir-") && d.examKey).map((d) => [d.examKey!, d.id]));

  const references = linkReferences(docs);
  const corpus: Corpus = {
    units: new Map(),
    docs: new Map(
      docs.map((d) => [
        d.id,
        { id: d.id, title: d.title, type: d.type, examKey: d.examKey, source: d.source, license: d.license, authors: d.authors },
      ])
    ),
    errors: [],
    warnings: [],
  };
  for (const doc of docs) {
    if (doc.orphanSolutions) corpus.warnings.push(`${doc.id}: ${doc.orphanSolutions} answers in a solution section match no task`);
    const excluded = exclude.get(doc.id);
    const original = doc.examKey && !doc.id.startsWith("udir-") ? udirBySitting.get(doc.examKey) : undefined;
    for (const unit of doc.units) {
      if (corpus.units.has(unit.id)) corpus.errors.push(`two units with the id ${unit.id}`);
      if (!UNIT_ID.test(unit.id)) corpus.errors.push(`unit id can't be annotated: ${unit.id}`);
      corpus.units.set(unit.id, {
        ...unit,
        ...(original ? { duplicateOf: original } : {}),
        ...(excluded ? { excluded: `is not teaching material: ${excluded}` } : {}),
        ...references.get(unit.id),
      });
    }
  }
  attachSolutions(corpus, docs, solutionFiles, udirBySitting, exclude);
  for (const id of exclude.keys())
    if (!docs.some((d) => d.id === id)) corpus.errors.push(`sources.yaml excludes ${id}, which isn't in the content`);
  return corpus;
}

/** A solution file's exam: the Udir transcription of the same sitting when we have it, otherwise NDLA's own file. */
function examFor(solution: SegmentedDocument, docs: SegmentedDocument[], udirBySitting: Map<string, string>) {
  const title = solution.title.replace(/^Løsning\s+/i, "");
  const key = examKeyOf(title);
  if (key && udirBySitting.has(key)) return udirBySitting.get(key)!;
  return docs.find((d) => d.type === "Eksamen" && (d.title.toLowerCase() === title.toLowerCase() || (key && d.examKey === key)))?.id;
}

function examKeyOf(title: string): string | null {
  const m = title.match(/^eksamen\b.*\b(høsten|våren)\s+20(\d{2})$/i);
  return m ? `r1-${m[1].toLowerCase() === "høsten" ? "h" : "v"}${m[2]}` : null;
}

/** Below this, the solution file's version of a task doesn't look like the exam's, and its answers aren't filed. */
const SAME_TASK = 0.3;

/**
 * File NDLA's worked solutions under the exam tasks they answer. A task's answers are filed only when its text
 * matches the exam's and it has as many answered parts as the exam task has subtasks; they are then filed in order
 * (NDLA numbers the subtasks 1., 2., where the exam letters them a), b)). Tasks that don't match are reported.
 */
function attachSolutions(
  corpus: Corpus,
  docs: SegmentedDocument[],
  solutionFiles: Map<string, string>,
  udirBySitting: Map<string, string>,
  exclude: Map<string, string>
) {
  for (const solution of docs.filter((d) => solutionFiles.has(d.id) && !exclude.has(d.id))) {
    const exam = examFor(solution, docs, udirBySitting);
    if (!exam) {
      corpus.warnings.push(`${solution.id}: no exam found for "${solution.title}"`);
      continue;
    }
    const parts = Object.groupBy(parseSolutionDocument(solutionFiles.get(solution.id)!), (p) => p.task);
    let filed = 0;
    const missed: string[] = [];
    for (const [taskPath, answers = []] of Object.entries(parts)) {
      const taskId = `${exam}#${taskPath}`;
      const task = corpus.units.get(taskId);
      const subtasks = [...corpus.units.values()].filter((u) => u.parent === taskId);
      const targets = subtasks.length ? subtasks : task ? [task] : [];
      const shown = [task?.text, subtasks[0]?.text].filter(Boolean).join("\n");
      if (!task || answers.length !== targets.length || overlap(answers[0].question, shown) < SAME_TASK) {
        missed.push(taskPath);
        continue;
      }
      answers.forEach((answer, i) => {
        const unit = corpus.units.get(targets[i].id)!;
        corpus.units.set(unit.id, { ...unit, solutions: [...unit.solutions, `NDLA løsningsforslag:\n\n${answer.solution}`] });
        filed++;
      });
    }
    if (missed.length)
      corpus.warnings.push(`${solution.id}: ${filed} answers filed under ${exam}; tasks not matched: ${missed.join(", ")}`);
  }
}
