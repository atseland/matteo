import { describe, expect, it } from "vitest";
import { plottable, ticks } from "./plot";

describe("axes", () => {
  it("puts round ticks across a range", () => {
    expect(ticks(-3, 3, 6)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(ticks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });

  it("never loops forever, and turns away ranges that can't be drawn", () => {
    // At this magnitude, adding the step doesn't change the value: the old loop never ended.
    expect(ticks(1e15, 1e15 + 1)).toEqual([]);
    expect(plottable([1e15, 1e15 + 1])).toBe(false);
    expect(plottable([2, 2])).toBe(false);
    expect(plottable([3, 2])).toBe(false);
    expect(plottable([0, Infinity])).toBe(false);
    expect(plottable([1000, 1000.0000001])).toBe(false);
    expect(plottable([-1e7, 0])).toBe(false);
    expect(plottable([-3, 6])).toBe(true);
    expect(plottable([0.001, 0.002])).toBe(true);
    expect(ticks(-1e6, 1e6, 8).length).toBeLessThanOrEqual(50);
  });
});
