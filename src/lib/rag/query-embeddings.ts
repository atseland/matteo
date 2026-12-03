/**
 * Query embeddings of questions students have sent, kept for a short while, so the same question again (a retry, a
 * resend) doesn't wait for Opper. A call that is still running is shared, not repeated.
 *
 * Scoped to the session user: one student's question never answers another's (nor shows, by timing, what someone
 * else asked). The key is a hash of the scope, the model and the text; no text is kept, and nothing is logged. In
 * memory only, per server process: vectors expire after a TTL (swept, not only when looked up again), at most
 * `maxEntries` are kept, and at most `maxPending` calls run at once (past that, the search goes on without one).
 */
import { createHash } from "node:crypto";
import { describeOpperError, embed, opperConfigured } from "@/lib/opper";
import { embeddingModel, type EmbeddingModel } from "./models";
import { takeSupportCall } from "./support-budget";

/** The question as the search reads it (retrieve.ts): the same text must give the same key. */
export const searchText = (text: string) => text.trim().slice(0, 2000);

export type EmbeddingLookup = {
  /** The embedding, or null when there is none (no key, the call failed, too many calls running). Never rejects. */
  vector: Promise<number[] | null>;
  /** cache: ready; pending: a call already running; opper: a new call; busy: too many calls; none: no key or text. */
  source: "cache" | "pending" | "opper" | "busy" | "none";
};

export type QueryEmbeddingsOptions = {
  maxEntries?: number;
  maxPending?: number;
  ttlMs?: number;
  now?: () => number;
  model?: EmbeddingModel;
  /** The call to Opper (default: embed with the day's support budget); null when there is no key. */
  fetch?: ((input: string, signal?: AbortSignal) => Promise<number[]>) | null;
};

export function createQueryEmbeddings(options: QueryEmbeddingsOptions = {}) {
  const { maxEntries = 200, maxPending = 16, ttlMs = 10 * 60_000, now = () => Date.now() } = options;
  const model = options.model ?? embeddingModel();
  const fetchVector =
    options.fetch === undefined
      ? opperConfigured()
        ? async (input: string, signal?: AbortSignal) => (await embed(model.id, [input], 10_000, takeSupportCall, signal))[0]
        : null
      : options.fetch;
  /** Kept vectors, least recently used first. */
  const vectors = new Map<string, { at: number; vector: Float32Array }>();
  /** Calls running now. Not evicted: each ends on its own (its timeout or the answer's signal). */
  const pending = new Map<string, Promise<number[] | null>>();

  const key = (scope: string, text: string) => createHash("sha256").update(`${scope}\0${model.id}\0${text}`).digest("base64url");

  function sweep() {
    const cutoff = now() - ttlMs;
    for (const [k, entry] of vectors) if (entry.at < cutoff) vectors.delete(k);
  }

  function keep(k: string, vector: number[]) {
    vectors.delete(k);
    vectors.set(k, { at: now(), vector: Float32Array.from(vector) });
    while (vectors.size > maxEntries) vectors.delete(vectors.keys().next().value!);
  }

  /**
   * The embedding of `text` for `scope` (the user id): from the cache, joined to a call already running, or a new call
   * whose result is kept. `signal` stops a new call.
   */
  function lookup(scope: string, text: string, signal?: AbortSignal): EmbeddingLookup {
    const question = searchText(text);
    if (!question || !fetchVector) return { vector: Promise.resolve(null), source: "none" };
    sweep();
    const k = key(scope, question);
    const kept = vectors.get(k);
    if (kept) {
      // Most recently used last, so the oldest goes first when the cache is full.
      vectors.delete(k);
      vectors.set(k, kept);
      return { vector: Promise.resolve(Array.from(kept.vector)), source: "cache" };
    }
    const running = pending.get(k);
    if (running) return { vector: running, source: "pending" };
    if (pending.size >= maxPending) return { vector: Promise.resolve(null), source: "busy" };
    const call = fetchVector(model.query(question), signal)
      .then(
        (vector) => {
          keep(k, vector);
          return vector;
        },
        (error: unknown) => {
          if (!signal?.aborted) console.error(`[retrieve] embedding failed: ${describeOpperError(error)}`);
          return null;
        }
      )
      .finally(() => pending.delete(k));
    pending.set(k, call);
    return { vector: call, source: "opper" };
  }

  return {
    lookup,
    sweep,
    size: () => vectors.size,
    clear: () => vectors.clear(),
  };
}

export type QueryEmbeddings = ReturnType<typeof createQueryEmbeddings>;

/** How often the server's cache drops expired vectors when no question comes. */
const SWEEP_EVERY_MS = 60_000;

let shared: QueryEmbeddings | undefined;

/** The server's cache (created on first use, when the environment is read), swept every minute. */
export function queryEmbeddings(): QueryEmbeddings {
  if (!shared) {
    const cache = createQueryEmbeddings();
    setInterval(cache.sweep, SWEEP_EVERY_MS).unref();
    shared = cache;
  }
  return shared;
}
