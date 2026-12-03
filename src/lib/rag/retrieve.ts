/**
 * Retrieval over the knowledge graph (db/migrations/005_knowledge_graph.sql).
 *
 * A question is matched up to three ways, and the ranked lists are merged with Reciprocal Rank Fusion:
 * - vector: the question's embedding against each unit's (what the unit means),
 * - text: Norwegian full-text search (exact words: "kjerneregelen", "ln"),
 * - graph: the concepts the question names, then the units that target them, closest in meaning first.
 * The candidates can then be reranked against the question (off by default; see the eval). Every step degrades:
 * without an Opper key there are no embeddings, and search falls back to text and the graph.
 *
 * Besides units, it returns the concepts the question is about, with what they build on and the typical errors
 * about them, so the tutor can check the layer underneath when a student is stuck.
 */
import { query } from "@/lib/query-deadline";
import { describeOpperError, embed, opperConfigured, rerank as rerankWith } from "@/lib/opper";
import { embeddingModel, RERANK_MODEL, type EmbeddingModel } from "./models";
import { reciprocalRankFusion } from "./rerank";
import { takeSupportCall } from "./support-budget";

export type RetrievedUnit = {
  id: string;
  docId: string;
  docTitle: string;
  headings: string[];
  role: "explains" | "example" | "exercise" | "exam";
  focus: string;
  context: string;
  sourceUrl: string | null;
  videos: { title: string; url: string }[];
  exam: { sitting: string | null; aids: boolean | null } | null;
  /** The concepts the unit targets. */
  targets: string[];
  score: number;
};

export type ConceptRef = { id: string; label: string; summary: string | null };

/** An NDLA video from the same pages as the units found, to offer as a link. */
export type RetrievedVideo = { title: string; url: string; page: string };

export type RetrievedConcept = ConceptRef & {
  kind: "concept" | "rule" | "method" | "misconception";
  anchor: string | null;
  keyDistinction: string | null;
  status: string | null;
  /** What it builds on, nearest first. */
  prerequisites: ConceptRef[];
  /** Typical errors about it. */
  misconceptions: ConceptRef[];
};

export type RetrieveOptions = {
  subject?: string;
  limit?: number;
  model?: EmbeddingModel;
  /** Precomputed embedding of the question (formatted with model.query), e.g. from the eval's cache. */
  queryEmbedding?: number[];
  /**
   * Ask Opper for the embedding when none is given (default true). False searches on text and the graph alone: what a
   * search does when the embedding didn't come in time (src/lib/rag/turn-retrieval.ts).
   */
  embed?: boolean;
  vector?: boolean;
  /** Full-text search. By default only when there is no embedding (no Opper key, or the call failed). */
  text?: boolean;
  graph?: boolean;
  /** Rerank the candidates. Off by default: neither reranker beat the embeddings in the eval. */
  rerank?: boolean;
  /** At most this many units from one page, so one long exercise set doesn't fill the list. */
  perDocument?: number;
  rerankModel?: string;
  /** How much the text and graph matches count against the vector match (1) when the lists are merged. */
  weights?: { text?: number; graph?: number };
  /**
   * Count the paid Opper calls (embedding, reranking) against the day's budget (OPPER_SUPPORT_DAILY_LIMIT); when it
   * is used up, the search runs on text and the graph. Default true; offline evals set it to false.
   */
  budget?: boolean;
  /** Aborts when the answer is stopped or out of time: no further paid call is made, and the search throws. */
  signal?: AbortSignal;
};

const CANDIDATES = 40;
/**
 * Set with the retrieval eval (evals/retrieval-r1.results.md). Text search only runs without an embedding, where it
 * is the main list. The graph changes the ranking little (within the eval's noise); its value is the concepts it
 * hands the tutor, and the units it finds when there are no embeddings.
 */
const TEXT_WEIGHT = 0.3;
const GRAPH_WEIGHT = 0.25;
const RERANK_CANDIDATES = 30;

type Ranked = { id: string }[];

async function vectorUnits(embedding: number[], model: string, subject: string): Promise<Ranked> {
  return query<{ id: string }>(
    `SELECT u.id FROM unit_embeddings e JOIN content_units u ON u.id = e.unit_id
     WHERE e.model = $1 AND u.subject = $3 AND u.searchable
     ORDER BY e.embedding <=> $2::vector LIMIT ${CANDIDATES}`,
    [model, JSON.stringify(embedding), subject]
  );
}

/** Full-text search where any word may match (a student's question rarely shares every word with the text). */
async function textUnits(text: string, subject: string): Promise<Ranked> {
  return query<{ id: string }>(
    `WITH q AS (
       SELECT to_tsquery('simple', string_agg(quote_literal(lexeme), ' | ')) AS q
       FROM unnest(to_tsvector('norwegian', $1))
     )
     SELECT u.id FROM content_units u, q
     WHERE q.q IS NOT NULL AND u.subject = $2 AND u.searchable AND u.fts @@ q.q
     ORDER BY ts_rank_cd(u.fts, q.q, 1) DESC LIMIT ${CANDIDATES}`,
    [text, subject]
  );
}

/**
 * The concepts a question is about: those it names (a label or alias found in the question, typo-tolerant), then
 * those closest in meaning. Topics are left out; they only group the others.
 */
async function matchConcepts(
  text: string,
  embedding: number[] | null,
  model: string,
  subject: string
): Promise<{ id: string; score: number }[]> {
  const named = await query<{ id: string; score: number }>(
    `SELECT n.id, max(word_similarity(name, fold_text($1))) AS score
     FROM kg_nodes n, unnest(string_to_array(n.names, ' | ')) AS name
     WHERE n.subject = $2 AND n.kind <> 'topic' AND length(name) >= 3
     GROUP BY n.id HAVING max(word_similarity(name, fold_text($1))) >= 0.75
     ORDER BY score DESC, max(length(name)) DESC LIMIT 6`,
    [text, subject]
  );
  const close = embedding
    ? await query<{ id: string; score: number }>(
        `SELECT n.id, 1 - (e.embedding <=> $2::vector) AS score
         FROM node_embeddings e JOIN kg_nodes n ON n.id = e.node_id
         WHERE e.model = $1 AND n.subject = $3 AND n.kind <> 'topic'
         ORDER BY e.embedding <=> $2::vector LIMIT 6`,
        [model, JSON.stringify(embedding), subject]
      )
    : [];
  const out = [...named];
  // Meaning alone is weaker evidence than a name; keep only the clearly closest.
  const best = close[0]?.score ?? 0;
  for (const c of close) if (c.score >= best - 0.05 && !out.some((o) => o.id === c.id)) out.push(c);
  return out.slice(0, 6);
}

/**
 * Units that target the question's concepts. Many units target the same concept (every chain rule exercise), so
 * among them the ones closest to the question in meaning come first; without an embedding, those that target the
 * best-matching concept do.
 */
async function graphUnits(
  concepts: string[],
  embedding: number[] | null,
  model: string,
  subject: string
): Promise<Ranked> {
  if (!concepts.length) return [];
  if (embedding) {
    return query<{ id: string }>(
      `SELECT u.id FROM content_units u JOIN unit_embeddings e ON e.unit_id = u.id AND e.model = $3
       WHERE u.subject = $2 AND u.searchable
         AND EXISTS (SELECT 1 FROM unit_nodes un WHERE un.unit_id = u.id AND un.relation <> 'uses' AND un.node_id = ANY($1))
       ORDER BY e.embedding <=> $4::vector LIMIT ${CANDIDATES}`,
      [concepts, subject, model, JSON.stringify(embedding)]
    );
  }
  return query<{ id: string }>(
    `SELECT u.id FROM unit_nodes un JOIN content_units u ON u.id = un.unit_id
     WHERE un.node_id = ANY($1) AND un.relation <> 'uses' AND u.subject = $2 AND u.searchable
     GROUP BY u.id
     ORDER BY min(array_position($1::text[], un.node_id)), bool_or(un.approved) DESC, u.id
     LIMIT ${CANDIDATES}`,
    [concepts, subject]
  );
}

type UnitRow = {
  id: string;
  doc_id: string;
  doc_title: string;
  headings: string[];
  role: RetrievedUnit["role"];
  focus: string;
  context: string;
  source_url: string | null;
  videos: RetrievedUnit["videos"];
  exam: RetrievedUnit["exam"];
  targets: string[] | null;
  subject: string;
  searchable: boolean;
};

async function loadUnits(ids: string[]): Promise<Map<string, UnitRow>> {
  const rows = await query<UnitRow>(
    `SELECT u.id, u.doc_id, u.doc_title, u.headings, u.role, u.focus, u.context, u.source_url, u.videos, u.exam, u.subject, u.searchable,
            array_agg(un.node_id) FILTER (WHERE un.relation = 'target') AS targets
     FROM content_units u LEFT JOIN unit_nodes un ON un.unit_id = u.id
     WHERE u.id = ANY($1) GROUP BY u.id`,
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/** What the reranker reads: where the unit stands, the unit itself, and the start of what it is shown with. */
function rerankText(u: UnitRow): string {
  const context = u.context === u.focus ? "" : `\n\n${u.context.slice(0, 1200)}`;
  return `${[u.doc_title, ...u.headings].join(" › ")}\n${u.focus.slice(0, 1500)}${context}`;
}

export async function describeConcepts(ids: string[], subject: string): Promise<RetrievedConcept[]> {
  if (!ids.length) return [];
  const nodes = await query<Omit<RetrievedConcept, "prerequisites" | "misconceptions"> & { key_distinction: string | null }>(
    `SELECT id, kind, label, summary, anchor, key_distinction, status FROM kg_nodes
     WHERE id = ANY($1) AND subject = $2`,
    [ids, subject]
  );
  // Prerequisites two steps down, nearest first; errors that point at the concept.
  const prerequisites = await query<{ for_id: string; id: string; label: string; summary: string | null; depth: number }>(
    `WITH RECURSIVE down(for_id, id, depth) AS (
       SELECT e.source, e.target, 1 FROM kg_edges e WHERE e.relation = 'requires' AND e.source = ANY($1)
       UNION
       SELECT d.for_id, e.target, d.depth + 1 FROM down d JOIN kg_edges e ON e.source = d.id AND e.relation = 'requires'
       WHERE d.depth < 2
     )
     SELECT d.for_id, n.id, n.label, n.summary, min(d.depth) AS depth
     FROM down d JOIN kg_nodes n ON n.id = d.id GROUP BY d.for_id, n.id ORDER BY depth, n.label`,
    [ids]
  );
  const misconceptions = await query<{ for_id: string; id: string; label: string; summary: string | null }>(
    `SELECT e.target AS for_id, n.id, n.label, n.summary FROM kg_edges e JOIN kg_nodes n ON n.id = e.source
     WHERE e.relation = 'about' AND e.target = ANY($1) ORDER BY n.label`,
    [ids]
  );
  const ref = ({ id, label, summary }: ConceptRef) => ({ id, label, summary });
  return ids
    .map((id) => nodes.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => n !== undefined)
    .map(({ key_distinction, ...n }) => ({
      ...n,
      keyDistinction: key_distinction,
      prerequisites: prerequisites.filter((p) => p.for_id === n.id).map(ref),
      misconceptions: misconceptions.filter((m) => m.for_id === n.id).map(ref),
    }));
}

/** Videos on the pages of `units`: first those whose film section points at one of the units ("eksempel 2"). */
export async function videosFor(units: RetrievedUnit[]): Promise<RetrievedVideo[]> {
  if (!units.length) return [];
  const rows = await query<{ doc_title: string; videos: { title: string; url: string }[]; points_at_found: boolean }>(
    `SELECT u.doc_title, u.videos,
            EXISTS (SELECT 1 FROM unit_refs r WHERE r.unit_id = u.id AND r.ref_id = ANY($2)) AS points_at_found
     FROM content_units u
     WHERE u.doc_id = ANY($1) AND jsonb_array_length(u.videos) > 0
     ORDER BY points_at_found DESC, array_position($1, u.doc_id), u.id`,
    [[...new Set(units.map((u) => u.docId))], units.map((u) => u.id)]
  );
  const seen = new Set<string>();
  const out: RetrievedVideo[] = [];
  for (const row of rows)
    for (const v of row.videos)
      if (v.url && !seen.has(v.url)) {
        seen.add(v.url);
        out.push({ title: v.title, url: v.url, page: row.doc_title });
      }
  return out.slice(0, 3);
}

export async function retrieve(
  text: string,
  options: RetrieveOptions = {}
): Promise<{ units: RetrievedUnit[]; concepts: RetrievedConcept[]; videos: RetrievedVideo[] }> {
  const {
    subject = "r1",
    limit = 5,
    model = embeddingModel(),
    vector = true,
    text: useText,
    graph = true,
    rerank = false,
    perDocument = 2,
    weights = {},
    budget = true,
    embed: mayEmbed = true,
    signal,
  } = options;
  signal?.throwIfAborted();
  const question = text.trim().slice(0, 2000);
  if (!question) return { units: [], concepts: [], videos: [] };

  let embedding = options.queryEmbedding ?? null;
  if (!embedding && mayEmbed && (vector || graph) && opperConfigured()) {
    try {
      [embedding] = await embed(model.id, [model.query(question)], 10_000, budget ? takeSupportCall : undefined, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      console.error("[retrieve] embedding failed, searching without it:", describeOpperError(error));
    }
  }

  const matched = graph ? await matchConcepts(question, embedding, model.id, subject) : [];
  const [byVector, byText, byGraph] = await Promise.all([
    vector && embedding ? vectorUnits(embedding, model.id, subject) : Promise.resolve([]),
    // Full-text search lowered the eval scores next to embeddings; it is the fallback when there are none.
    (useText ?? !embedding) ? textUnits(question, subject) : Promise.resolve([]),
    graph ? graphUnits(matched.map((c) => c.id), embedding, model.id, subject) : Promise.resolve([]),
  ]);

  const fused = reciprocalRankFusion(
    [byVector, byText, byGraph].map((list) => list.map((r) => r.id)),
    60,
    [1, weights.text ?? TEXT_WEIGHT, weights.graph ?? GRAPH_WEIGHT]
  );
  const candidates = fused.slice(0, rerank ? RERANK_CANDIDATES : limit * 4).map((f) => f.id);
  const rows = await loadUnits(candidates);
  let ranked = candidates.map((id, i) => ({ id, score: fused[i].score }));

  signal?.throwIfAborted();
  if (rerank && opperConfigured() && ranked.length > 1) {
    try {
      const docs = ranked.map((r) => rerankText(rows.get(r.id)!));
      const scores = await rerankWith(options.rerankModel ?? RERANK_MODEL, question, docs, docs.length, 15_000, budget ? takeSupportCall : undefined, signal);
      ranked = scores.map((s) => ({ id: ranked[s.index].id, score: s.score }));
    } catch (error) {
      if (signal?.aborted) throw error;
      console.error("[retrieve] reranking failed, keeping the fused order:", describeOpperError(error));
    }
  }

  const perDoc = new Map<string, number>();
  const units: RetrievedUnit[] = [];
  for (const { id, score } of ranked) {
    const row = rows.get(id);
    if (!row) continue;
    const count = perDoc.get(row.doc_id) ?? 0;
    if (count >= perDocument) continue;
    perDoc.set(row.doc_id, count + 1);
    units.push({
      id,
      docId: row.doc_id,
      docTitle: row.doc_title,
      headings: row.headings,
      role: row.role,
      focus: row.focus,
      context: row.context,
      sourceUrl: row.source_url,
      videos: row.videos,
      exam: row.exam,
      targets: row.targets ?? [],
      score,
    });
    if (units.length >= limit) break;
  }

  const [concepts, videos] = await Promise.all([questionConcepts(units, matched.map((c) => c.id), subject), videosFor(units)]);
  return { units, concepts, videos };
}

/**
 * The question's concepts: those it names or is closest to (`named`, best first), what a matched typical error is
 * about, and what the best units are about.
 */
async function questionConcepts(units: RetrievedUnit[], named: string[], subject: string): Promise<RetrievedConcept[]> {
  const counts = new Map<string, number>();
  for (const u of units.slice(0, 3)) for (const t of u.targets) counts.set(t, (counts.get(t) ?? 0) + 1);
  const fromUnits = [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const edges = named.length
    ? await query<{ source: string; relation: string; target: string }>(
        `WITH RECURSIVE down(source, target, depth) AS (
           SELECT source, target, 1 FROM kg_edges WHERE relation = 'requires' AND source = ANY($1)
           UNION
           SELECT d.source, e.target, d.depth + 1 FROM down d
           JOIN kg_edges e ON e.source = d.target AND e.relation = 'requires' WHERE d.depth < 3
         )
         SELECT source, 'requires' AS relation, target FROM down WHERE target = ANY($1)
         UNION
         SELECT source, relation, target FROM kg_edges WHERE relation = 'about' AND source = ANY($1)`,
        [named]
      )
    : [];
  // A concept that another matched concept builds on is shown under "Bygger på" already ("funksjon" in a question
  // about continuity).
  const underneath = new Set(edges.filter((e) => e.relation === "requires").map((e) => e.target));
  const matched = named.filter((id) => !underneath.has(id)).slice(0, 3);
  const about = edges.filter((e) => e.relation === "about" && matched.includes(e.source));
  const conceptIds = [...new Set([...about.map((a) => a.target), ...matched, ...fromUnits.slice(0, matched.length ? 1 : 2)])].slice(0, 4);
  return describeConcepts(conceptIds, subject);
}

/**
 * The units with these ids again, in this order, with the concepts they are about and their videos: what an answer
 * that follows up on the previous one builds on (an answer in a gap, a pointing at the board), without a new search.
 * Units no longer in the subject or no longer searchable are left out.
 */
export async function retrieveByIds(
  ids: string[],
  options: { subject?: string } = {}
): Promise<{ units: RetrievedUnit[]; concepts: RetrievedConcept[]; videos: RetrievedVideo[] }> {
  const { subject = "r1" } = options;
  const wanted = [...new Set(ids)].slice(0, 10);
  if (!wanted.length) return { units: [], concepts: [], videos: [] };
  const rows = await loadUnits(wanted);
  const units: RetrievedUnit[] = [];
  for (const id of wanted) {
    const row = rows.get(id);
    if (!row || row.subject !== subject || !row.searchable) continue;
    units.push({
      id,
      docId: row.doc_id,
      docTitle: row.doc_title,
      headings: row.headings,
      role: row.role,
      focus: row.focus,
      context: row.context,
      sourceUrl: row.source_url,
      videos: row.videos,
      exam: row.exam,
      targets: row.targets ?? [],
      score: 0,
    });
  }
  const [concepts, videos] = await Promise.all([questionConcepts(units, [], subject), videosFor(units)]);
  return { units, concepts, videos };
}
