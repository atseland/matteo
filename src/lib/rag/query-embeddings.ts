/**
 * Query embeddings kept for a short while, so the search for a question needn't wait for Opper when the embedding is
 * already there: from the student's draft (the composer sends it while the student types, /api/chat/prefetch) or an
 * earlier search of the same text. A call that is still running is shared, not repeated.
 *
 * Scoped to the session user: one student's draft never answers another's question (nor shows, by timing, what someone
 * else typed). The key is a hash of the scope, the model and the text; no text is kept, and nothing is logged. In
 * memory only, per server process, with a TTL and a size cap.
 */
import { createHash } from "node:crypto";
import { describeOpperError, embed, opperConfigured } from "@/lib/opper";
import { embeddingModel, type EmbeddingModel } from "./models";
import { takeSupportCall } from "./support-budget";

/** The question as the search reads it (retrieve.ts): the same text must give the same key. */
export const searchText = (text: string) => text.trim().slice(0, 2000);

export type EmbeddingLookup = {
  /** The embedding, or null when there is none (no key, the call failed). Never rejects. */
  vector: Promise<number[] | null>;
  /** cache: ready; pending: a call already running (a draft's); opper: a new call; none: no Opper key or no text. */
  source: "cache" | "pending" | "opper" | "none";
};

type Entry = { at: number; vector?: Float32Array; pending?: Promise<number[] | null> };

export type QueryEmbeddingsOptions = {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
  model?: EmbeddingModel;
  /** The call to Opper (default: embed with the day's support budget); null when there is no key. */
  fetch?: ((input: string, signal?: AbortSignal) => Promise<number[]>) | null;
};

export function createQueryEmbeddings(options: QueryEmbeddingsOptions = {}) {
  const { maxEntries = 200, ttlMs = 10 * 60_000, now = () => Date.now() } = options;
  const model = options.model ?? embeddingModel();
  const fetchVector =
    options.fetch === undefined
      ? opperConfigured()
        ? async (input: string, signal?: AbortSignal) => (await embed(model.id, [input], 10_000, takeSupportCall, signal))[0]
        : null
      : options.fetch;
  const entries = new Map<string, Entry>();

  const key = (scope: string, text: string) => createHash("sha256").update(`${scope}\0${model.id}\0${text}`).digest("base64url");

  function fresh(k: string): Entry | undefined {
    const entry = entries.get(k);
    if (!entry) return undefined;
    if (!entry.pending && now() - entry.at > ttlMs) {
      entries.delete(k);
      return undefined;
    }
    // Most recently used last, so the oldest goes first when the cache is full.
    entries.delete(k);
    entries.set(k, entry);
    return entry;
  }

  function store(k: string, entry: Entry) {
    entries.set(k, entry);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
  }

  /**
   * The embedding of `text` for `scope` (the user id): from the cache, joined to a call already running, or a new call
   * whose result is kept. `signal` stops a new call (not one another request shares).
   */
  function lookup(scope: string, text: string, signal?: AbortSignal): EmbeddingLookup {
    const question = searchText(text);
    if (!question || !fetchVector) return { vector: Promise.resolve(null), source: "none" };
    const k = key(scope, question);
    const entry = fresh(k);
    if (entry?.vector) return { vector: Promise.resolve(Array.from(entry.vector)), source: "cache" };
    if (entry?.pending) return { vector: entry.pending, source: "pending" };
    const pending = fetchVector(model.query(question), signal).then(
      (vector) => {
        if (entries.get(k)?.pending === pending) store(k, { at: now(), vector: Float32Array.from(vector) });
        return vector;
      },
      (error: unknown) => {
        if (entries.get(k)?.pending === pending) entries.delete(k);
        if (!signal?.aborted) console.error(`[retrieve] embedding failed: ${describeOpperError(error)}`);
        return null;
      }
    );
    store(k, { at: now(), pending });
    return { vector: pending, source: "opper" };
  }

  return {
    lookup,
    /** Starts the embedding of a draft, if it isn't kept or running already. */
    prefetch: (scope: string, text: string) => lookup(scope, text).vector,
    size: () => entries.size,
    clear: () => entries.clear(),
  };
}

export type QueryEmbeddings = ReturnType<typeof createQueryEmbeddings>;

let shared: QueryEmbeddings | undefined;

/** The server's cache (created on first use, when the environment is read). */
export function queryEmbeddings(): QueryEmbeddings {
  return (shared ??= createQueryEmbeddings());
}
