import { describe, expect, it } from "vitest";
import type { Figure } from "@/lib/ui-types";
import { curveEquation, curveName, describeGraph, describePoint, fmtNumber, fmtValue, prettyExpression, sharedHoleCurve, tableXs, valueTable } from "./graph-data";

/** (x² − 4)/(x − 2): the line x + 2 with a hole in (2, 4), sampled as the server samples it. */
const samples = (from: number, to: number) =>
  Array.from({ length: 241 }, (_, k) => from + (k * (to - from)) / 240)
    .filter((x) => Math.abs(x - 2) > 1e-9)
    .map((x) => [Number(x.toPrecision(4)), Number((x + 2).toPrecision(4))] as [number, number]);

const hole: Figure = {
  kind: "figure",
  id: "g1",
  x: [-2, 5],
  y: [0, 7],
  curves: [{ label: "f", expression: "(x^2-4)/(x-2)", segments: [samples(-2, 5).filter(([x]) => x < 2), samples(-2, 5).filter(([x]) => x > 2)] }],
  points: [
    { label: "A", x: 1, y: 3 },
    { label: "hull", x: 2, y: 4, open: true },
    { label: "B", x: 3, y: 5 },
  ],
  lines: [],
};
const computed: Figure = {
  ...hole,
  table: { x: [1, 1.9, 1.99, 2, 2.01, 2.1, 3], values: [[3, 3.9, 3.99, null, 4.01, 4.1, 5]] },
};

describe("numbers and expressions as a student reads them", () => {
  it("uses a decimal comma and a real minus sign, and says when a number is rounded", () => {
    expect(fmtNumber(-1.5)).toBe("−1,5");
    expect(fmtNumber(0.00000001234)).toBe("0,00000001234");
    expect(fmtValue(3.99, true)).toBe("3,99");
    expect(fmtValue(6.685894442, true)).toBe("≈ 6,68589");
    expect(fmtValue(3.9, false)).toBe("≈ 3,9");
    expect(fmtValue(1e-12, true)).toBe("0");
  });

  it("writes a Giac expression the way it is written by hand", () => {
    expect(prettyExpression("(x^2-4)/(x-2)")).toBe("(x² − 4)/(x − 2)");
    expect(prettyExpression("-3*x^3+sqrt(x)")).toBe("−3·x³ + √(x)");
    expect(prettyExpression("x^23")).toBe("x^23");
    expect([curveName("f"), curveName("ln(x)")]).toEqual(["f(x)", "ln(x)"]);
  });
});

describe("the table of values", () => {
  it("closes in on a hole from both sides, with the marked points", () => {
    expect(tableXs(hole)).toEqual([1, 1.9, 1.99, 2, 2.01, 2.1, 3]);
  });

  it("looks at round values and around a marked point where there is no hole", () => {
    expect(tableXs({ x: [-3, 3], points: [{ label: "bunnpunkt", x: 0.5, y: 0 }], lines: [] })).toEqual([-3, -2, -1, 0, 0.4, 0.5, 0.6, 1, 2, 3]);
  });

  it("shows the computed values, and the hole as not defined", () => {
    const table = valueTable(computed);
    expect(table.exact).toBe(true);
    expect(table.rows.map((r) => [r.x, r.cells[0].text])).toEqual([
      [1, "3"],
      [1.9, "3,9"],
      [1.99, "3,99"],
      [2, "ikke definert (hull)"],
      [2.01, "4,01"],
      [2.1, "4,1"],
      [3, "5"],
    ]);
    expect(table.rows[3].special).toBe(true);
  });

  it("reads a graph saved without a table off its samples, and says the values are approximate", () => {
    const table = valueTable(hole);
    expect(table.exact).toBe(false);
    const at = table.rows.findIndex((r) => r.x === 2);
    // No sample, but the graph marks the hole.
    expect(table.rows[at].cells[0].text).toBe("ikke definert (hull)");
    // The samples right beside the hole, one on each side.
    expect(table.rows[at - 1].x).toBeGreaterThan(1.95);
    expect(table.rows[at + 1].x).toBeLessThan(2.05);
    expect(table.rows.every((r) => r.x === 2 || r.cells[0].text.startsWith("≈ "))).toBe(true);
  });

  it("keeps the graph's own coordinates to the last digit", () => {
    const xs = tableXs({ x: [0, 3], points: [{ label: "hull", x: 1.234567890123, y: 2, open: true }], lines: [] });
    expect(xs).toContain(1.234567890123);
    // The neighbours picked around it lose the noise of the subtraction.
    expect(xs).toContain(1.13456789012);
    expect(tableXs({ x: [0, 4], points: [{ label: "hull", x: 2, y: 4, open: true }], lines: [] })).toEqual([1.9, 1.99, 2, 2.01, 2.1]);
  });

  it("shows a sampled value on a vertical line, and says nothing about a value it doesn't have", () => {
    // x² with its axis of symmetry drawn: the sample at x = 0 is there.
    const xs = Array.from({ length: 241 }, (_, k) => (k - 120) / 40);
    const parabola: Figure = {
      ...hole,
      x: [-3, 3],
      y: [-1, 10],
      curves: [{ label: "f", expression: "x^2", segments: [xs.map((x) => [x, Number((x * x).toPrecision(4))])] }],
      points: [],
      lines: [{ axis: "x", value: 0, label: "symmetrilinje" }],
    };
    expect(valueTable(parabola).rows.find((r) => r.x === 0)).toMatchObject({ special: true, cells: [{ text: "≈ 0", kind: "value" }] });
    // Without the sample (it may only be outside the view), the table doesn't call the function undefined.
    const gap: Figure = { ...parabola, curves: [{ ...parabola.curves[0], segments: [parabola.curves[0].segments[0].filter(([x]) => x !== 0)] }] };
    expect(valueTable(gap).rows.find((r) => r.x === 0)!.cells[0]).toEqual({ text: "ikke tilgjengelig", kind: "missing" });
  });

  it("calls a vertical line not defined, not a hole", () => {
    const pole: Figure = {
      ...hole,
      curves: [{ label: "f", expression: "1/(x-1)", segments: [] }],
      points: [],
      lines: [{ axis: "x", value: 1, label: "x = 1" }],
      table: { x: [0.9, 1, 1.1], values: [[-10, null, 10]] },
    };
    expect(valueTable(pole).rows[1].cells[0]).toEqual({ text: "ikke definert", kind: "undefined" });
  });
});

describe("the description", () => {
  it("says what the graph shows: the curve, its shape, the hole and the points", () => {
    expect(describeGraph(computed)).toEqual([
      // The equation is left to the component that writes the legend's.
      ["Grafen viser ", { label: "f", expression: "(x^2-4)/(x-2)" }, ", for x fra −2 til 5. y-aksen går fra 0 til 7."],
      "Kurven f stiger hele veien.",
      "Hull ved x = 2: en åpen sirkel der funksjonen ikke er definert.",
      "Markerte punkter: A (1, 3) og B (3, 5).",
    ]);
  });

  it("names the curves as equations, or says it can't write one", () => {
    expect(curveEquation("f", "x^2")).toBe("f(x) = x^{2}");
    expect(curveEquation("ln(x)", "ln(x)")).toBe("\\ln(x) = \\ln(x)");
    expect(curveEquation("f", "x^2 +")).toBeNull();
    const curves = ["x", "x^2x", "x+1"].map((expression, i) => ({ label: "fgh"[i], expression, segments: [] }));
    expect(describeGraph({ ...hole, curves })[0]).toEqual([
      "Grafen viser ",
      { label: "f", expression: "x" },
      ", ",
      { label: "g", expression: "x^2x" },
      " og ",
      { label: "h", expression: "x+1" },
      expect.stringMatching(/^, for x fra/),
    ]);
  });

  it("says where a curve turns, tells curves apart by their stroke, and names the dashed lines", () => {
    const xs = Array.from({ length: 241 }, (_, k) => -3 + k / 40);
    const text = describeGraph({
      ...hole,
      x: [-3, 3],
      y: [-1, 10],
      curves: [
        { label: "f", expression: "x^2", segments: [xs.map((x) => [x, Number((x * x).toPrecision(4))])] },
        { label: "g", expression: "1", segments: [xs.map((x) => [x, 1])] },
      ],
      points: [],
      lines: [{ axis: "y", value: -0.5, label: "asymptote" }],
    });
    expect(text).toContain("Kurven f (heltrukken) synker fra x = −3 til x ≈ 0 og stiger fra x ≈ 0 til x = 3.");
    expect(text).toContain("Kurven g (stiplet) er vannrett hele veien.");
    expect(text).toContain("Stiplet vannrett linje: y = −0,5 («asymptote»).");
  });

  it("does not join the two sides of an asymptote into one stretch", () => {
    const side = (from: number, to: number) =>
      Array.from({ length: 50 }, (_, k) => from + (k * (to - from)) / 49).map((x) => [x, 1 / (x - 1)] as [number, number]);
    const text = describeGraph({ ...hole, x: [-1, 3], y: [-10, 10], curves: [{ label: "f", expression: "1/(x-1)", segments: [side(-1, 0.9), side(1.1, 3)] }], points: [] });
    expect(text[1]).toBe("Kurven f synker på hver del av grafen.");
  });
});

describe("holes and their curves", () => {
  const two: Figure = {
    ...hole,
    curves: [
      { label: "f", expression: "x+2", segments: [] },
      { label: "g", expression: "x+2.1", segments: [] },
    ],
    points: [{ label: "hull", x: 2, y: 4, open: true, on: "f" }],
    table: { x: [1.9, 2, 2.1], values: [[3.9, 4, 4.1], [4.4, 4.5, 4.6]] },
  };

  it("closes the cell of the curve with the hole, though the CAS has a value there, and no other", () => {
    const row = valueTable(two).rows[1];
    expect(row.cells.map((c) => c.text)).toEqual(["ikke definert (hull)", "4,5"]);
    const other = valueTable({ ...two, points: [{ ...two.points[0], on: "g" }] }).rows[1];
    expect(other.cells.map((c) => c.text)).toEqual(["4", "ikke definert (hull)"]);
    // Saved before holes named their curve: the curve passing closest.
    const unnamed = valueTable({ ...two, points: [{ label: "hull", x: 2, y: 4, open: true }] }).rows[1];
    expect(unnamed.cells.map((c) => c.kind)).toEqual(["hole", "value"]);
  });

  it("keeps the value at a jump that the graph marks as a filled point", () => {
    const jump: Figure = {
      ...two,
      curves: [two.curves[0]],
      points: [two.points[0], { label: "A", x: 2, y: 1 }],
      table: { x: [2], values: [[1]] },
    };
    expect(valueTable(jump).rows[0].cells[0].text).toBe("1");
  });

  it("says «≈» when the x shown is rounded", () => {
    expect(describePoint("hull", 1.23456, 2, true)).toBe("hull ved x ≈ 1,235");
    expect(describePoint("hull", -1.5, 2, true)).toBe("hull ved x = −1,5");
  });

  it("names the curve of holes that share their x", () => {
    const both: Figure = { ...two, points: [two.points[0], { label: "hull", x: 2, y: 4.1, open: true, on: "g" }] };
    expect([0, 1].map((i) => sharedHoleCurve(both, i))).toEqual(["f", "g"]);
    expect(sharedHoleCurve(two, 0)).toBeUndefined();
    expect(describeGraph(both).filter((s): s is string => typeof s === "string" && s.startsWith("Hull")).map((s) => s.split(":")[0])).toEqual([
      "Hull på kurven f ved x = 2",
      "Hull på kurven g ved x = 2",
    ]);
  });
});

describe("a point as the student reads it", () => {
  it("names a hole by its x value only, and a filled point with its coordinates", () => {
    expect(describePoint("hull", 2, 4, true)).toBe("hull ved x = 2");
    expect(describePoint("A (2, 4)", 2, 4, true)).toBe("hull ved x = 2");
    // A pointer stored before it said whether the point is open.
    expect(describePoint("hull", 2, 4)).toBe("hull ved x = 2");
    expect(describePoint("A", 1, 3)).toBe("A (1, 3)");
    expect(describePoint("hull", 1, 3, false)).toBe("hull (1, 3)");
  });
});
