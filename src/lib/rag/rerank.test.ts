import { describe, it, expect } from "vitest";
import { reciprocalRankFusion } from "./rerank";

describe("reciprocalRankFusion", () => {
  it("ranks items found by several searches highest", () => {
    const result = reciprocalRankFusion([
      ["a", "b", "c"],
      ["b", "d", "a"],
      ["b", "e"],
    ]);
    expect(result[0].id).toBe("b");
    expect(result[1].id).toBe("a");
    expect(result).toHaveLength(5);
  });

  it("keeps the order of a single list, and ignores empty ones", () => {
    expect(reciprocalRankFusion([["a", "b", "c"], []]).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(reciprocalRankFusion([[], []])).toEqual([]);
  });

  it("weighs rank differences more with a smaller k", () => {
    const gap = (k: number) => {
      const [first, second] = reciprocalRankFusion([["a", "b"]], k);
      return first.score - second.score;
    };
    expect(gap(1)).toBeGreaterThan(gap(60));
  });

  it("counts each item once per list", () => {
    const result = reciprocalRankFusion([
      ["a", "b", "c"],
      ["a", "b", "c"],
    ]);
    expect(result.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
