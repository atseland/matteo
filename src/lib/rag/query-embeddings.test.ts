import { describe, expect, it, vi } from "vitest";
import { createQueryEmbeddings } from "./query-embeddings";

const model = { id: "test-model", query: (t: string) => `Q: ${t}` };

function setup(options: { maxEntries?: number; ttlMs?: number; maxPending?: number } = {}) {
  let now = 0;
  const calls: string[] = [];
  const pending: { resolve: (v: number[]) => void; reject: (e: unknown) => void }[] = [];
  const fetch = vi.fn((input: string) => {
    calls.push(input);
    return new Promise<number[]>((resolve, reject) => pending.push({ resolve, reject }));
  });
  const cache = createQueryEmbeddings({ ...options, model, fetch, now: () => now });
  return { cache, calls, pending, tick: (ms: number) => (now += ms) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("query embeddings", () => {
  it("fetches once, then answers from the cache, with the model's query form", async () => {
    const { cache, calls, pending } = setup();
    const first = cache.lookup("alice", "  Hva er kjerneregelen?  ");
    expect(first.source).toBe("opper");
    pending[0].resolve([0.5, 0.25]);
    expect(await first.vector).toEqual([0.5, 0.25]);
    const again = cache.lookup("alice", "Hva er kjerneregelen?");
    expect(again.source).toBe("cache");
    expect(await again.vector).toEqual([0.5, 0.25]);
    expect(calls).toEqual(["Q: Hva er kjerneregelen?"]);
  });

  it("joins a call still running for the same student and text instead of making another", async () => {
    const { cache, calls, pending } = setup();
    const first = cache.lookup("alice", "Løs e^(2x)=5");
    const second = cache.lookup("alice", "Løs e^(2x)=5");
    expect(second.source).toBe("pending");
    pending[0].resolve([1]);
    expect(await second.vector).toEqual([1]);
    expect(await first.vector).toEqual([1]);
    expect(calls).toHaveLength(1);
  });

  it("is per student: another student's question never uses it", async () => {
    const { cache, calls, pending } = setup();
    cache.lookup("alice", "Hva er en grenseverdi?");
    pending[0].resolve([1]);
    await settle();
    expect(cache.lookup("bob", "Hva er en grenseverdi?").source).toBe("opper");
    expect(calls).toHaveLength(2);
  });

  it("forgets a failed call, so the next lookup tries again, and never rejects", async () => {
    const { cache, pending } = setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = cache.lookup("alice", "Hva er ln?");
    pending[0].reject(new Error("boom: the student's text"));
    expect(await first.vector).toBeNull();
    expect(cache.lookup("alice", "Hva er ln?").source).toBe("opper");
    expect(errors.mock.calls.flat().join(" ")).not.toContain("student's text");
    errors.mockRestore();
  });

  it("sweeps out every expired vector, not only the one looked up again", async () => {
    const { cache, pending, tick } = setup({ ttlMs: 1000 });
    cache.lookup("a", "en");
    cache.lookup("a", "to");
    pending[0].resolve([1]);
    pending[1].resolve([2]);
    await settle();
    expect(cache.size()).toBe(2);
    tick(1001);
    cache.sweep();
    expect(cache.size()).toBe(0);
  });

  it("keeps at most maxEntries vectors, the oldest going first, and never drops a call still running", async () => {
    const { cache, pending } = setup({ maxEntries: 2 });
    cache.lookup("a", "en");
    pending[0].resolve([1]);
    await settle();
    cache.lookup("a", "to");
    cache.lookup("a", "tre");
    // Two calls running: they are not counted as kept vectors and can't be evicted.
    expect(cache.lookup("a", "to").source).toBe("pending");
    pending[1].resolve([2]);
    pending[2].resolve([3]);
    await settle();
    expect(cache.size()).toBe(2);
    expect(cache.lookup("a", "en").source).toBe("opper");
  });

  it("caps the calls running at once: past it, no call (the search goes on without the embedding)", async () => {
    const { cache, calls, pending } = setup({ maxPending: 2 });
    cache.lookup("a", "en");
    cache.lookup("b", "to");
    const third = cache.lookup("c", "tre");
    expect(third.source).toBe("busy");
    expect(await third.vector).toBeNull();
    expect(calls).toHaveLength(2);
    pending[0].resolve([1]);
    await settle();
    expect(cache.lookup("c", "tre").source).toBe("opper");
  });

  it("does nothing without a key or without text", async () => {
    const cache = createQueryEmbeddings({ model, fetch: null });
    const lookup = cache.lookup("alice", "Hva er derivasjon?");
    expect(lookup.source).toBe("none");
    expect(await lookup.vector).toBeNull();
    const { cache: withKey, calls } = setup();
    expect(withKey.lookup("alice", "   ").source).toBe("none");
    expect(calls).toHaveLength(0);
  });
});
