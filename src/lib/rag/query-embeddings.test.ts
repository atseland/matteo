import { describe, expect, it, vi } from "vitest";
import { createQueryEmbeddings } from "./query-embeddings";

const model = { id: "test-model", query: (t: string) => `Q: ${t}` };

function setup(options: { maxEntries?: number; ttlMs?: number } = {}) {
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

  it("joins a call still running (the draft's) instead of making another", async () => {
    const { cache, calls, pending } = setup();
    const draft = cache.prefetch("alice", "Løs e^(2x)=5");
    const sent = cache.lookup("alice", "Løs e^(2x)=5");
    expect(sent.source).toBe("pending");
    pending[0].resolve([1]);
    expect(await sent.vector).toEqual([1]);
    expect(await draft).toEqual([1]);
    expect(calls).toHaveLength(1);
  });

  it("is per student: another student's draft is never used", async () => {
    const { cache, calls, pending } = setup();
    cache.prefetch("alice", "Hva er en grenseverdi?");
    pending[0].resolve([1]);
    await Promise.resolve();
    const bob = cache.lookup("bob", "Hva er en grenseverdi?");
    expect(bob.source).toBe("opper");
    expect(calls).toHaveLength(2);
  });

  it("forgets a failed call, so the next lookup tries again, and never rejects", async () => {
    const { cache, pending } = setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = cache.lookup("alice", "Hva er ln?");
    pending[0].reject(new Error("boom: the student's text"));
    expect(await first.vector).toBeNull();
    expect(cache.lookup("alice", "Hva er ln?").source).toBe("opper");
    // The log names the kind of error only.
    expect(errors.mock.calls.flat().join(" ")).not.toContain("student's text");
    errors.mockRestore();
  });

  it("drops entries past their TTL and the oldest past the cap", async () => {
    const { cache, pending, tick } = setup({ maxEntries: 2, ttlMs: 1000 });
    cache.lookup("a", "en");
    pending[0].resolve([1]);
    await Promise.resolve();
    tick(1001);
    expect(cache.lookup("a", "en").source).toBe("opper");
    cache.lookup("a", "to");
    cache.lookup("a", "tre");
    expect(cache.size()).toBe(2);
    expect(cache.lookup("a", "en").source).toBe("opper");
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
