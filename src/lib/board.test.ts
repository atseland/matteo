import { describe, expect, it } from "vitest";
import { findPart, layoutLine, lineProblem, marked, MARK_CLASS } from "./board";

describe("board lines", () => {
  it("accepts LaTeX KaTeX can draw, and turns away $, links and raw HTML hooks", () => {
    expect(lineProblem("f'(x) = 2x \\cdot e^x + x^2 e^x")).toBeNull();
    expect(lineProblem("$f(x)$")).toMatch(/\$/);
    expect(lineProblem("\\frac{1}{")).toMatch(/LaTeX/);
    expect(lineProblem("\\href{https://x.test}{a}")).toMatch(/kommando/);
    expect(lineProblem("\\htmlClass{x}{a}")).toMatch(/kommando/);
  });

  it("finds a sub-expression spacing aside, and only a whole one", () => {
    const line = "(u \\cdot v)' = u'v + u v'";
    const found = findPart(line, "uv'");
    expect(found).toEqual({ start: line.indexOf("u v'"), end: line.length });
    expect(findPart(line, "w")).toMatch(/står ikke/);
    // Half a fraction is not a sub-expression.
    expect(findPart("\\frac{x^2-4}{x-2}", "{x^2-4}{x")).toMatch(/helt deluttrykk/);
    // Nor the end of a command name: «dot» in \cdot.
    expect(findPart("2x \\cdot e^x", "dot")).toMatch(/helt deluttrykk/);
  });

  it("wraps marks in the marker class, last first so the offsets hold", () => {
    expect(marked("a + b + c", [{ line: 1, start: 0, end: 1, label: "" }, { line: 1, start: 8, end: 9, label: "" }])).toBe(
      `\\htmlClass{${MARK_CLASS}}{a} + b + \\htmlClass{${MARK_CLASS}}{c}`
    );
  });

  it("splits a line at its top-level arrows into parts the student can point at", () => {
    const pieces = layoutLine({ latex: "u = x^2 \\to u' = 2x" }, []);
    expect(pieces.map((p) => (p.kind === "math" ? [p.source, p.pointable] : "gap"))).toEqual([
      ["u = x^2", true],
      ["\\to", false],
      ["u' = 2x", true],
    ]);
    // An arrow inside a limit's subscript is not a split.
    expect(layoutLine({ latex: "\\lim_{x \\to 2} f(x) = 4" }, [])).toHaveLength(1);
  });

  it("puts the student's gap where \\square stands in a «din tur» line, keeping a mark before it", () => {
    const line = { latex: "f'(x) = 2x \\cdot e^x + \\square", status: "din_tur" as const };
    const pieces = layoutLine(line, [{ line: 1, start: 0, end: 5, label: "" }]);
    expect(pieces.map((p) => p.kind)).toEqual(["math", "gap"]);
    expect(pieces[0].kind === "math" && pieces[0].latex).toContain(`\\htmlClass{${MARK_CLASS}}{f'(x)}`);
    // Not a «din tur» line: the square is just a square.
    expect(layoutLine({ latex: "a + \\square" }, []).map((p) => p.kind)).toEqual(["math"]);
  });

  it("keeps a mark that spans an arrow whole, by not splitting the line", () => {
    const latex = "a \\to b";
    const pieces = layoutLine({ latex }, [{ line: 1, start: 0, end: latex.length, label: "" }]);
    expect(pieces).toHaveLength(1);
  });
});
