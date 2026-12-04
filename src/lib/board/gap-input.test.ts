import { describe, expect, it } from "vitest";
import type { BoardView, LineView } from "./content";
import { gapExpression } from "./gap-input";
import { openGaps } from "./gap-reading";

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

describe("what the student types", () => {
  it("reads a decimal comma and superscripts", () => {
    expect(gapExpression(" 0,5 ")).toBe("0.5");
    expect(gapExpression("x²")).toBe("x^2");
    expect(gapExpression("f(1,2)")).toBe("f(1,2)");
  });

  it("reads letters side by side in maths as a product, and x(…) as x times", () => {
    expect(gapExpression("2xe^x+x^2e^x")).toBe("2x*e^x+x^2*e^x");
    expect(gapExpression("xe^x")).toBe("x*e^x");
    expect(gapExpression("x(x+1)")).toBe("x*(x+1)");
    expect(gapExpression("e^x(2x+x^2)")).toBe("e^x*(2x+x^2)");
  });

  it("leaves words, functions and role names alone", () => {
    expect(gapExpression("vet ikke")).toBe("vet ikke");
    expect(gapExpression("2*sin(x)")).toBe("2*sin(x)");
    expect(gapExpression("sqrt(x)+exp(x)")).toBe("sqrt(x)+exp(x)");
    expect(gapExpression("2ytre(x)", new Set(["ytre"]))).toBe("2ytre(x)");
    expect(gapExpression("f(x)")).toBe("f(x)");
  });
});

describe("the open gaps the page shows", () => {
  it("lists each open gap with its line's number, source and the left side it goes on from", () => {
    const view = board(line("u.1", { source: "f'(x)=2*x" }), line("u.2", { source: "=2*□", gap: "a", gapKey: "k1" }), line("u.3", { gap: "b" }));
    expect(openGaps(view)).toEqual([{ gap: "a", key: "k1", number: 2, source: "=2*□", lhs: "f'(x)", variables: ["x"] }]);
  });

  it("lists none when no gap is open", () => {
    expect(openGaps(board(line("u.1")))).toEqual([]);
  });
});
