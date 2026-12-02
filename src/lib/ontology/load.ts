/**
 * Load a subject's ontology (ontology/<subject>/*.yaml) and, when it is present locally, its content. Used by the
 * check, the annotation pipeline, the database loader and the retrieval eval, so they all see the same thing.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { contentDirs, loadCorpus, type Corpus } from "./corpus";
import { AnnotationsFile, GoalsFile, NodesFile, SourcesFile } from "./schema";

export async function loadOntology(root: string, subject: string) {
  const dir = path.join(root, "ontology", subject);
  const load = async <T>(file: string, schema: { parse: (data: unknown) => T }): Promise<T> =>
    schema.parse(parse(await readFile(path.join(dir, file), "utf8")));
  const { nodes, planned } = await load("nodes.yaml", NodesFile);
  const goalsFile = await load("goals.yaml", GoalsFile);
  const { annotations } = await load("annotations.yaml", AnnotationsFile);
  const { exclude } = await load("sources.yaml", SourcesFile);
  const dirs = contentDirs(root, subject);
  const corpus: Corpus | null = await loadCorpus(dirs, new Map(exclude.map((e) => [e.doc, e.reason])));
  // The transcribed exams (udir-*) are local and not distributed. Without them, their annotations describe nothing,
  // so a fresh checkout with only NDLA's content leaves them out instead of failing.
  const examsPresent = existsSync(dirs[2]);
  const isExam = (a: { unit: string }) => a.unit.startsWith("udir-");
  const skippedExamAnnotations = examsPresent ? 0 : annotations.filter(isExam).length;
  return {
    dir,
    nodes,
    planned,
    goals: goalsFile.goals,
    goalsFile,
    annotations: examsPresent ? annotations : annotations.filter((a) => !isExam(a)),
    skippedExamAnnotations,
    corpus,
  };
}

export type LoadedOntology = Awaited<ReturnType<typeof loadOntology>>;
