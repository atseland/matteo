import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Retrieved } from "./context";
import { currentQueryDeadline } from "@/lib/query-deadline";
import { createQueryEmbeddings } from "./query-embeddings";

const found: Retrieved = { units: [], concepts: [], videos: [{ title: "Video", url: "https://ndla.test/v", page: "Side" }] };
const retrieve = vi.hoisted(() => vi.fn());
const retrieveByIds = vi.hoisted(() => vi.fn());
vi.mock("./retrieve", () => ({ retrieve, retrieveByIds }));

import { previousUnitIds, retrieveForTurn } from "./turn-retrieval";

const model = { id: "m", query: (t: string) => t };

/** An embedding cache whose Opper call answers after `ms` (never, when undefined). */
function embeddingsAfter(ms: number | undefined) {
  return createQueryEmbeddings({
    model,
    fetch: () => new Promise<number[]>((resolve) => (ms === undefined ? undefined : setTimeout(() => resolve([0.1, 0.2]), ms))),
  });
}

describe("retrieveForTurn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    retrieve.mockReset().mockResolvedValue(found);
    retrieveByIds.mockReset().mockResolvedValue(found);
  });
  afterEach(() => vi.useRealTimers());

  it("searches with the embedding when it comes within the budget", async () => {
    const embeddings = embeddingsAfter(100);
    const result = retrieveForTurn({ kind: "search", text: "Hva er kjerneregelen?" }, { scope: "alice", embeddings, embedBudgetMs: 600 });
    await vi.advanceTimersByTimeAsync(100);
    const { retrieved, parts } = await result;
    expect(retrieved).toBe(found);
    expect(parts).toMatchObject({ mode: "full", embedding: "opper" });
    expect(retrieve).toHaveBeenCalledWith("Hva er kjerneregelen?", expect.objectContaining({ queryEmbedding: [0.1, 0.2], embed: false }));
  });

  it("goes on without it at the budget: text and the graph, no call to Opper from the search", async () => {
    const embeddings = embeddingsAfter(5000);
    const result = retrieveForTurn({ kind: "search", text: "Hva er kjerneregelen?" }, { scope: "alice", embeddings, embedBudgetMs: 600 });
    await vi.advanceTimersByTimeAsync(600);
    const { parts } = await result;
    expect(parts).toMatchObject({ mode: "lexical", embedding: "late" });
    expect(parts.embedMs).toBeGreaterThanOrEqual(600);
    expect(retrieve).toHaveBeenCalledWith("Hva er kjerneregelen?", expect.objectContaining({ queryEmbedding: undefined, embed: false }));
    // The late embedding is kept: the same question again finds it.
    await vi.advanceTimersByTimeAsync(5000);
    expect(embeddings.lookup("alice", "Hva er kjerneregelen?").source).toBe("cache");
  });

  it("uses the embedding of the same question from a moment ago at once", async () => {
    const embeddings = embeddingsAfter(300);
    void embeddings.lookup("alice", "Løs e^(2x)=5").vector;
    await vi.advanceTimersByTimeAsync(300);
    const { parts } = await retrieveForTurn({ kind: "search", text: "Løs e^(2x)=5" }, { scope: "alice", embeddings, embedBudgetMs: 600 });
    expect(parts).toMatchObject({ mode: "full", embedding: "cache", embedMs: 0 });
  });

  it("builds a follow-up on the previous answer's units, without a search", async () => {
    const embeddings = embeddingsAfter(100);
    const { parts } = await retrieveForTurn({ kind: "reuse", unitIds: ["u1", "u2"] }, { scope: "alice", embeddings });
    expect(parts.mode).toBe("reused");
    expect(retrieveByIds).toHaveBeenCalledWith(["u1", "u2"]);
    expect(retrieve).not.toHaveBeenCalled();
    expect(embeddings.size()).toBe(0);
  });

  it("holds the search's database queries to its own hard limit, not only to the answer's deadline", async () => {
    let deadline: number | undefined;
    retrieve.mockImplementation(async () => ((deadline = currentQueryDeadline()), found));
    const started = performance.now();
    const result = retrieveForTurn({ kind: "search", text: "Hva er en vektor?" }, { scope: "a", embeddings: embeddingsAfter(10), deadline: started + 60_000, hardLimitMs: 1500 });
    await vi.advanceTimersByTimeAsync(10);
    await result;
    expect(deadline).toBeDefined();
    expect(deadline!).toBeLessThanOrEqual(started + 1500 + 1);
  });

  it("answers without curriculum past the hard limit, and when the search fails", async () => {
    retrieve.mockReturnValue(new Promise(() => {}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const slow = retrieveForTurn({ kind: "search", text: "Hva er en vektor?" }, { scope: "a", embeddings: embeddingsAfter(10), embedBudgetMs: 600, hardLimitMs: 1500 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(await slow).toMatchObject({ retrieved: { units: [], concepts: [], videos: [] }, parts: { mode: "failed" } });

    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    retrieve.mockRejectedValue(new Error("db down"));
    const failing = retrieveForTurn({ kind: "search", text: "Hva er en vektor?" }, { scope: "a", embeddings: embeddingsAfter(10), embedBudgetMs: 600 });
    await vi.advanceTimersByTimeAsync(10);
    expect((await failing).parts.mode).toBe("failed");
    warn.mockRestore();
    errors.mockRestore();
  });

  it("skips, and stops at once when the answer is stopped", async () => {
    expect((await retrieveForTurn({ kind: "skip" }, { scope: "a" })).parts.mode).toBe("skipped");
    const stop = new AbortController();
    const result = retrieveForTurn({ kind: "search", text: "Hva er en vektor?" }, { scope: "a", embeddings: embeddingsAfter(undefined), embedBudgetMs: 600, signal: stop.signal });
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect((await result).retrieved.units).toEqual([]);
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("previousUnitIds", () => {
  it("gives the sources of the latest answer, not of older ones", () => {
    const history = [
      { role: "user", sources: [] },
      { role: "assistant", sources: [{ id: "old" }] },
      { role: "user", sources: null },
      { role: "assistant", sources: [{ id: "u1" }, { id: "u2" }] },
      { role: "user", sources: [] },
    ];
    expect(previousUnitIds(history)).toEqual(["u1", "u2"]);
    expect(previousUnitIds([{ role: "user" }])).toEqual([]);
  });
});
