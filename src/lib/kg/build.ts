/**
 * Turn a loaded ontology and its content into the rows the database holds (db/migrations/005_knowledge_graph.sql).
 * Pure: the loader (scripts/kg/load.ts) writes the rows, the annotation pipeline and the eval read the same texts.
 */
import type { DocInfo } from "../ontology/corpus";
import { approvalFingerprint } from "../ontology/graph";
import type { LoadedOntology } from "../ontology/load";
import type { Annotation, Node, UnitRole } from "../ontology/schema";
import { annotatable, withContext, type Unit } from "../ontology/segment";

/** Longest text sent for embedding. Units longer than this are rare (long theory sections); their start is kept. */
const EMBED_CHARS = 8000;

export type NodeRow = {
  id: string;
  kind: Node["kind"];
  label: string;
  aliases: string[];
  summary: string | null;
  course: string;
  goals: string[];
  anchor: string | null;
  key_distinction: string | null;
  status: string | null;
  names: string;
};

export type EdgeRow = { source: string; relation: "requires" | "broader" | "related" | "about"; target: string };

export type UnitRow = {
  id: string;
  doc_id: string;
  doc_title: string;
  doc_type: string;
  source_url: string | null;
  license: string | null;
  authors: string[];
  kind: Unit["kind"];
  headings: string[];
  role: UnitRole | null;
  parent_id: string | null;
  section_id: string | null;
  focus: string;
  context: string;
  hints: string[];
  solutions: string[];
  videos: { title: string; url: string }[];
  exam: { sitting: string | null; aids: boolean | null } | null;
  searchable: boolean;
  not_searchable_reason: string | null;
  search_text: string;
  solution_check: SolutionCheck | null;
};

/** The CAS check of a unit's worked solution (data/exams/<subject>-lk20/checks/*.yaml). */
export type SolutionCheck = { verdict: "ok" | "error" | "partial" | "not-checkable"; answer: string; note: string };

export type UnitNodeRow = { unit_id: string; node_id: string; relation: "target" | "uses" | "misconception"; approved: boolean };

/** What kind of material a unit is, read from where it stands. An annotation can say otherwise. */
export function roleOf(unit: Unit): UnitRole {
  if (unit.docType === "Eksamen" || unit.id.startsWith("udir-")) return "exam";
  if (unit.kind !== "section" || unit.docType === "Oppgave") return "exercise";
  if (unit.headings.some((h) => /^eksempel\b/i.test(h))) return "example";
  return "explains";
}

/** For exam units: which sitting, and whether aids were allowed (Udir's del 1 is without, del 2 with). */
export function examOf(unit: Unit, doc: DocInfo | undefined): UnitRow["exam"] {
  if (unit.docType !== "Eksamen") return null;
  const part = unit.id.split("#")[1].match(/^del-(\d)/)?.[1];
  return { sitting: doc?.examKey ?? null, aids: part ? part === "2" : null };
}

/** The page and headings a unit stands under, "Kjerneregelen › Eksempel 1". */
export function unitTitle(unit: Unit, doc: DocInfo | undefined): string {
  // A page's first heading often repeats its title.
  return [doc?.title, ...unit.headings].filter((part, i, all) => part && part !== all[i - 1]).join(" › ");
}

/** What a unit is embedded as: where it stands, then what the student sees. */
export function unitEmbeddingText(unit: Unit, units: Map<string, Unit>, doc: DocInfo | undefined): string {
  return `${unitTitle(unit, doc)}\n\n${withContext(unit, units).text}`.slice(0, EMBED_CHARS);
}

/** What a node is embedded as: its names and what it means. */
export function nodeEmbeddingText(node: Node): string {
  const names = node.aliases.length ? `${node.label} (${node.aliases.join(", ")})` : node.label;
  return [names, node.summary].filter(Boolean).join("\n");
}

/** Lowercase with accents and æøå folded, the way the database's fold_text() (unaccent) does it. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}

/** A node's names, folded, for typo-tolerant lookup (kg_nodes.names, trigram-indexed). */
export function foldNames(node: Node): string {
  return fold([node.label, ...node.aliases].join(" | "));
}

export function nodeRows(nodes: Node[]): { nodes: NodeRow[]; edges: EdgeRow[] } {
  const rows = nodes.map((n) => ({
    id: n.id,
    kind: n.kind,
    label: n.label,
    aliases: n.aliases,
    summary: n.summary ?? null,
    course: n.course,
    goals: n.goals,
    anchor: n.anchor ?? null,
    key_distinction: n.key_distinction ?? null,
    status: n.status ?? null,
    names: foldNames(n),
  }));
  const edges: EdgeRow[] = nodes.flatMap((n) => [
    ...n.requires.map((target) => ({ source: n.id, relation: "requires" as const, target })),
    ...n.broader.map((target) => ({ source: n.id, relation: "broader" as const, target })),
    ...n.related.map((target) => ({ source: n.id, relation: "related" as const, target })),
    ...n.about.map((target) => ({ source: n.id, relation: "about" as const, target })),
  ]);
  return { nodes: rows, edges };
}

export function unitRows(
  ontology: LoadedOntology,
  checks: Map<string, SolutionCheck> = new Map()
): {
  units: UnitRow[];
  unitNodes: UnitNodeRow[];
  refs: { unit_id: string; ref_id: string }[];
} {
  const corpus = ontology.corpus;
  if (!corpus) throw new Error("the content isn't here (data/ is local and gitignored)");
  const annotations = new Map<string, Annotation>(ontology.annotations.map((a) => [a.unit, a]));
  const units: UnitRow[] = [];
  const unitNodes: UnitNodeRow[] = [];
  const refs: { unit_id: string; ref_id: string }[] = [];

  for (const unit of corpus.units.values()) {
    const doc = corpus.docs.get(unit.id.split("#")[0]);
    const reason = annotatable(unit, corpus.units);
    const { text } = withContext(unit, corpus.units);
    const annotation = annotations.get(unit.id);
    units.push({
      id: unit.id,
      doc_id: doc?.id ?? unit.id.split("#")[0],
      doc_title: doc?.title ?? "",
      doc_type: unit.docType,
      source_url: doc?.source.startsWith("https://") ? doc.source : null,
      license: doc?.license || null,
      authors: doc?.authors ?? [],
      kind: unit.kind,
      headings: unit.headings,
      role: annotation?.role ?? roleOf(unit),
      parent_id: unit.parent ?? null,
      section_id: unit.section ?? null,
      focus: unit.text,
      context: text,
      hints: unit.hints,
      solutions: unit.solutions,
      videos: unit.videos ?? [],
      exam: examOf(unit, doc),
      searchable: reason === null,
      not_searchable_reason: reason,
      search_text: `${unitTitle(unit, doc)}\n${text}`,
      // A check is only meaningful for the solutions it checked.
      solution_check: unit.solutions.length ? (checks.get(unit.id) ?? null) : null,
    });
    for (const ref of unit.refers ?? []) refs.push({ unit_id: unit.id, ref_id: ref });
    if (annotation) {
      const approved = annotation.fingerprint === approvalFingerprint(annotation, unit, corpus.units);
      for (const node_id of annotation.targets) unitNodes.push({ unit_id: unit.id, node_id, relation: "target", approved });
      for (const node_id of annotation.uses) unitNodes.push({ unit_id: unit.id, node_id, relation: "uses", approved });
      for (const node_id of annotation.misconceptions)
        unitNodes.push({ unit_id: unit.id, node_id, relation: "misconception", approved });
    }
  }
  return { units, unitNodes, refs };
}
