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
import { segmentDocument, UNIT_ID, type SegmentedDocument, type Unit } from "./segment";

export type Corpus = {
  units: Map<string, Unit>;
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
  for (const dir of present) {
    for (const file of (await readdir(dir)).sort()) {
      if (file.endsWith(".md")) docs.push(segmentDocument(await readFile(path.join(dir, file), "utf8")));
    }
  }

  // An exam sitting can come both as our own transcription from Udir and as NDLA's file. The Udir one is the source
  // the rest of the project uses (figures, CAS-checked solutions), so NDLA's copy is kept out of annotation.
  const udirBySitting = new Map(docs.filter((d) => d.id.startsWith("udir-") && d.examKey).map((d) => [d.examKey!, d.id]));

  const references = linkReferences(docs);
  const corpus: Corpus = { units: new Map(), errors: [], warnings: [] };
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
  for (const id of exclude.keys())
    if (!docs.some((d) => d.id === id)) corpus.errors.push(`sources.yaml excludes ${id}, which isn't in the content`);
  return corpus;
}
