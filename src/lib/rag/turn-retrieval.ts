/**
 * The search for one tutor answer with the board v2, off the critical path. The first board step must come within a
 * few seconds (CLAUDE.md), and the search is the one thing before the model call that can take seconds: the query
 * embedding at Opper took 0.5–4 s in the evals, the database 15–50 ms. So:
 *
 * - the embedding has a budget (RETRIEVAL_EMBED_BUDGET_MS, default 600 ms). Not there by then, the search runs on text
 *   and the graph alone (the fallback without an Opper key), and the answer goes on. The late embedding is still kept,
 *   so a retry of the same question gets it;
 * - an embedding of the same question from a moment ago (a retry), or one still on its way, is used:
 *   src/lib/rag/query-embeddings.ts;
 * - an answer that follows up on the previous one (an answer in a gap, approving a photo's reading, pointing at the
 *   board) doesn't search: it builds on the units the previous answer had, read again by id;
 * - the whole search has a hard ceiling (RETRIEVAL_HARD_LIMIT_MS, default 1500 ms) after which the answer goes on
 *   without curriculum: the tutor can answer without it, and a slow database mustn't hold the board.
 *
 * It never throws: a failing search gives no curriculum, not a failed answer.
 */
import type { RetrievalParts } from "@/lib/ai/answer-clock";
import { describeError } from "@/lib/chat-log";
import { envInt } from "@/lib/env";
import { withQueryDeadline } from "@/lib/query-deadline";
import type { Retrieved } from "./context";
import { queryEmbeddings, type QueryEmbeddings } from "./query-embeddings";
import { retrieve, retrieveByIds } from "./retrieve";

export const NOTHING_FOUND: Retrieved = { units: [], concepts: [], videos: [] };

/** What the answer searches with: the student's question, the previous answer's units, or nothing. */
export type RetrievalPlan = { kind: "search"; text: string } | { kind: "reuse"; unitIds: string[] } | { kind: "skip" };

export type TurnRetrieval = { retrieved: Retrieved; parts: RetrievalParts; startedAt: number; endedAt: number };

export const embedBudgetMs = () => envInt("RETRIEVAL_EMBED_BUDGET_MS", 600, { min: 0 });
export const hardLimitMs = () => envInt("RETRIEVAL_HARD_LIMIT_MS", 1500, { min: 100 });

/** Resolves to `fallback` after `ms`, or when `signal` aborts, unless `promise` settles first. */
function within<T>(promise: Promise<T>, ms: number, fallback: T, signal?: AbortSignal): Promise<{ value: T; late: boolean }> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ value: fallback, late: true });
    const done = (value: T, late: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ value, late });
    };
    const onAbort = () => done(fallback, true);
    const timer = setTimeout(() => done(fallback, true), ms);
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => done(value, false),
      () => done(fallback, false)
    );
  });
}

export async function retrieveForTurn(
  plan: RetrievalPlan,
  options: {
    /** Whose search this is (the session user's id): the embedding cache is per user. */
    scope: string;
    signal?: AbortSignal;
    /** The answer's deadline (performance.now() time) for the database queries. */
    deadline?: number;
    embedBudgetMs?: number;
    hardLimitMs?: number;
    embeddings?: QueryEmbeddings;
  }
): Promise<TurnRetrieval> {
  const startedAt = performance.now();
  const ms = () => Math.round(performance.now() - startedAt);
  const finish = (retrieved: Retrieved, parts: RetrievalParts): TurnRetrieval => ({ retrieved, parts, startedAt, endedAt: performance.now() });
  if (plan.kind === "skip" || options.signal?.aborted) return finish(NOTHING_FOUND, { mode: "skipped" });

  const budget = options.embedBudgetMs ?? embedBudgetMs();
  const ceiling = options.hardLimitMs ?? hardLimitMs();
  // The search's queries stop at its own hard limit (or the answer's deadline, if that comes first): past it nothing
  // more is scheduled, a statement running is cancelled, and no connection is waited for, so a slow search can't hold
  // the pool the history and the board are read from.
  const deadline = Math.min(options.deadline ?? Infinity, startedAt + ceiling);
  const work = async (): Promise<{ retrieved: Retrieved; parts: RetrievalParts }> => {
    if (plan.kind === "reuse") {
      const retrieved = await withQueryDeadline(deadline, () => retrieveByIds(plan.unitIds));
      return { retrieved, parts: { mode: "reused", dbMs: ms() } };
    }
    const lookup = (options.embeddings ?? queryEmbeddings()).lookup(options.scope, plan.text, options.signal);
    const { value: vector, late } = await within(lookup.vector, budget, null, options.signal);
    const embedMs = ms();
    options.signal?.throwIfAborted();
    const embedding: RetrievalParts["embedding"] = vector
      ? (lookup.source as "cache" | "pending" | "opper")
      : lookup.source === "none" || lookup.source === "busy"
        ? lookup.source
        : late
          ? "late"
          : "failed";
    const retrieved = await withQueryDeadline(deadline, () =>
      retrieve(plan.text, { queryEmbedding: vector ?? undefined, embed: false, signal: options.signal })
    );
    return { retrieved, parts: { mode: vector ? "full" : "lexical", embedding, embedMs, dbMs: ms() - embedMs } };
  };

  const failed = { retrieved: NOTHING_FOUND, parts: { mode: "failed" } as RetrievalParts };
  const attempt = work().catch((error: unknown) => {
    if (!options.signal?.aborted) console.error(`[chat] retrieval failed: ${describeError(error)}`);
    return failed;
  });
  const { value, late } = await within(attempt, ceiling, failed, options.signal);
  if (late && !options.signal?.aborted) console.warn("[chat] retrieval passed its hard limit; answering without curriculum");
  return finish(value.retrieved, value.parts);
}

/** The ids of the units the latest answer in the history was built on (its sources), for a follow-up answer. */
export function previousUnitIds(history: readonly { role: string; sources?: readonly { id: string }[] | null }[]): string[] {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "assistant") return (m.sources ?? []).map((s) => s.id);
  }
  return [];
}
