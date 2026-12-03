import { describe, expect, it } from "vitest";
import type { BoardView, LineView } from "./content";
import { gapExpression, shownGapKey } from "./gap-input";

const line = (id: string, extra: Partial<LineView> = {}): LineView => ({
  id,
  kind: "uttrykk",
  role: "steg",
  align: { lhs: null, rest: "x" },
  terms: [],
  speech: null,
  source: "x",
  check: null,
  ...extra,
});

const board = (...lines: LineView[]): BoardView => ({
  fields: [{ kind: "utregning", id: "u", column: "venstre", lines }],
  marks: [],
  legend: [],
});

describe("the gap's input", () => {
  it("reads a decimal comma and superscripts", () => {
    expect(gapExpression(" 0,5 ")).toBe("0.5");
    expect(gapExpression("x²")).toBe("x^2");
    expect(gapExpression("f(1,2)")).toBe("f(1,2)");
  });
});

describe("the gap the page shows", () => {
  it("names the one open gap drawn on the board", () => {
    expect(shownGapKey(board(line("u.1"), line("u.2", { gap: "svar", gapKey: "k1" })))).toBe("k1");
  });

  it("names none when no gap is open, or more than one is", () => {
    expect(shownGapKey(board(line("u.1")))).toBeUndefined();
    expect(shownGapKey(board(line("u.1", { gap: "a", gapKey: "k1" }), line("u.2", { gap: "b", gapKey: "k2" })))).toBeUndefined();
  });
});
