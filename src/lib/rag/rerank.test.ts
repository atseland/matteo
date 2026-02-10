import { describe, it, expect } from "vitest";
import { reciprocalRankFusion } from "./rerank";

describe("reciprocalRankFusion", () => {
  it("ranks items appearing in both lists higher", () => {
    const vector = ["a", "b", "c"];
    const fts = ["b", "d", "a"];

    const result = reciprocalRankFusion(vector, fts);

    // "a" and "b" appear in both lists, should rank highest
    expect(result[0].id).toBe("b"); // rank 2 in vector + rank 1 in fts
    expect(result[1].id).toBe("a"); // rank 1 in vector + rank 3 in fts
    expect(result.length).toBe(4);
  });

  it("gives lower score to items in only one list", () => {
    const vector = ["a", "b"];
    const fts = ["c", "d"];

    const result = reciprocalRankFusion(vector, fts);

    // All items appear in only one list, but rank 1 items should score higher
    const scores = Object.fromEntries(result.map((r) => [r.id, r.score]));
    expect(scores["a"]).toBeGreaterThan(scores["b"]);
    expect(scores["c"]).toBeGreaterThan(scores["d"]);
  });

  it("handles empty lists", () => {
    expect(reciprocalRankFusion([], [])).toEqual([]);
    expect(reciprocalRankFusion(["a"], []).length).toBe(1);
    expect(reciprocalRankFusion([], ["b"]).length).toBe(1);
  });

  it("respects custom k parameter", () => {
    const vector = ["a"];
    const fts = ["a"];

    const resultK60 = reciprocalRankFusion(vector, fts, 60);
    const resultK1 = reciprocalRankFusion(vector, fts, 1);

    // Smaller k amplifies rank differences
    expect(resultK1[0].score).toBeGreaterThan(resultK60[0].score);
  });

  it("deduplicates items across lists", () => {
    const vector = ["a", "b", "c"];
    const fts = ["a", "b", "c"];

    const result = reciprocalRankFusion(vector, fts);
    const ids = result.map((r) => r.id);

    expect(ids.length).toBe(3);
    expect(new Set(ids).size).toBe(3);
  });
});
