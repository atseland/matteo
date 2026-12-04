import { describe, expect, it } from "vitest";
import type { MarkView } from "@/lib/board/content";
import { arrowHead, badgeAt, BADGE_RADIUS, connectorPath, right, ringBox, ringPath, routeArrow, union, type Rect } from "./geometry";
import { gapExpression, gapPreview } from "./gap-preview";
import { columnRows, columnsOf, FIELD_GAP, ownerOf, placeNotes } from "./layout";
import { drawMarks, targetPaths, type Measurement } from "./marks";
import { numberLine } from "./number-line";
import { EXAMPLES } from "./examples";

const rect = (x: number, y: number, w = 40, h = 20): Rect => ({ x, y, w, h });
const numbers = (d: string) => [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("the shapes", () => {
  it("rings a term outside its box, closer at the sides of a short one", () => {
    const box = rect(100, 100, 150, 30);
    const points = numbers(ringPath(box));
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    expect(Math.min(...xs)).toBeLessThan(box.x - 5);
    expect(Math.max(...xs)).toBeGreaterThan(box.x + box.w + 5);
    expect(Math.min(...ys)).toBeLessThan(box.y - 4);
    expect(Math.max(...ys)).toBeGreaterThan(box.y + box.h + 4);
    expect(ringBox(rect(0, 0, 30)).w).toBeLessThan(ringBox(rect(0, 0, 100)).w - 70);
  });

  it("closes the ring on its own start, leaving no stroke beside it", () => {
    for (const box of [rect(100, 100, 150, 30), rect(0, 0, 20, 14)]) {
      const d = ringPath(box);
      const points = numbers(d);
      expect(points.at(-1)).toEqual(points[0]);
      expect(d.endsWith("Z")).toBe(true);
    }
  });

  it("routes an arrow round what stands between its ends", () => {
    const from = rect(20, 100);
    const to = rect(420, 100);
    const wall = rect(180, 60, 100, 70);
    const route = routeArrow(from, to, [wall], { w: 600, h: 400 });
    expect(route.crossings).toBe(0);
    // It arrives next to the target, with a head that points into it.
    expect(Math.hypot(route.end.x - 440, route.end.y - 110)).toBeLessThan(40);
    expect(arrowHead(route)).toMatch(/^M.+Z$/);
  });

  it("keeps badges on the board and off each other", () => {
    const first = badgeAt(rect(100, 50), [], { w: 390, h: 600 });
    const second = badgeAt(rect(100, 50), [first], { w: 390, h: 600 });
    expect(Math.hypot(second.x - first.x, second.y - first.y)).toBeGreaterThanOrEqual(2 * BADGE_RADIUS);
    const edge = badgeAt(rect(370, 2), [], { w: 390, h: 600 });
    expect(edge.x).toBeLessThanOrEqual(390 - BADGE_RADIUS);
    expect(edge.y).toBeGreaterThanOrEqual(BADGE_RADIUS);
  });

  it("joins a note to its term from above or below, and not sideways", () => {
    expect(connectorPath(rect(100, 100), rect(80, 140, 200))).toBe("M120,122 L120,139");
    expect(connectorPath(rect(100, 100), rect(200, 100))).toBeNull();
    // Far to the side with little between them: it would lie along the line.
    expect(connectorPath(rect(300, 100), rect(20, 126, 200))).toBeNull();
    expect(union([rect(0, 0, 0, 0)])).toBeNull();
  });

  it("never crosses another note on its way: beside the note between, or round it on the left", () => {
    // Two notes stacked under one ringed line (E1: «holder ikke», then the tutor's note).
    const line = rect(20, 100, 180, 40);
    const first = rect(20, 150, 90, 26);
    const second = rect(20, 186, 180, 26);
    const crosses = (d: string, r: Rect) => {
      const ps = numbers(d);
      for (let i = 1; i < ps.length; i++) {
        for (let k = 0; k <= 20; k++) {
          const x = ps[i - 1][0] + ((ps[i][0] - ps[i - 1][0]) * k) / 20;
          const y = ps[i - 1][1] + ((ps[i][1] - ps[i - 1][1]) * k) / 20;
          if (x > r.x && x < right(r) && y > r.y && y < r.y + r.h) return true;
        }
      }
      return false;
    };
    const beside = connectorPath(line, second, [first])!;
    expect(beside).not.toBeNull();
    expect(crosses(beside, first)).toBe(false);
    // The note between is as wide as the one below: the stroke goes round it on the left.
    const wide = rect(20, 150, 180, 26);
    const round = connectorPath(line, second, [wide])!;
    expect(round).not.toBeNull();
    expect(crosses(round, wide)).toBe(false);
  });
});

describe("the mark layer", () => {
  const measurement: Measurement = {
    width: 800,
    height: 400,
    targets: { "e.2": rect(20, 80, 120), "e.2.h": rect(80, 80, 60), "r.1": rect(450, 40, 90), "t.r1": rect(20, 100, 120) },
    lines: { "e.2": rect(20, 80, 120), "r.1": rect(450, 40, 90) },
    blocks: [],
    notes: [{ id: "n", target: "t.r1", rect: rect(20, 300, 120) }],
    signs: [{ slot: "1d", rect: rect(80, 80, 20) }, { slot: "operasjon", rect: rect(0, 0) }, { slot: "3", rect: rect(0, 40) }],
    gaps: {},
    heights: {},
    overwide: [], checkUnder: [],
  };
  const marks: MarkView[] = [
    { kind: "ring", id: "a", target: "e.2", byCode: true },
    { kind: "tusj", id: "b", target: "r.1", byCode: false },
    { kind: "pil", id: "c", from: "e.2.h", to: "r.1" },
    { kind: "stryk", id: "d", target: "gone.1", byCode: false },
  ];

  it("puts the marker band behind the content and the rest over it", () => {
    const { back, front } = drawMarks(marks, [], measurement, true);
    expect(back.map((s) => s.kind)).toEqual(["band"]);
    expect(front.filter((s) => s.kind === "stroke").map((s) => (s as { mark: string }).mark)).toEqual(["ring", "pil"]);
  });

  it("starts an arrow from inside a ring outside the ring", () => {
    const { front } = drawMarks(marks, [], measurement, true);
    const arrow = front.find((s) => s.kind === "stroke" && s.mark === "pil") as { d: string };
    const [x, y] = numbers(arrow.d)[0];
    const ring = ringBox(measurement.targets["e.2"]);
    expect(x >= ring.x && x <= ring.x + ring.w && y >= ring.y && y <= ring.y + ring.h).toBe(false);
  });

  it("outlines a target whose note is far away instead of stretching a stroke to it", () => {
    const { front } = drawMarks([], [], measurement, true);
    expect(front.some((s) => s.kind === "outline")).toBe(true);
    expect(front.some((s) => s.kind === "connector")).toBe(false);
  });

  it("draws the signs of the roles that need more than a colour", () => {
    const { front } = drawMarks([], [], { ...measurement, notes: [] }, true);
    expect(front.map((s) => s.kind)).toEqual(["sign", "frame", "sign"]);
  });

  it("looks for what marks, highlights and notes point at", () => {
    expect(targetPaths(marks, [{ id: "h", target: "o" }], [{ target: "t.r1" }])).toEqual(["e.2", "r.1", "e.2.h", "gone.1", "o", "t.r1"]);
  });
});

describe("placing", () => {
  const e7 = EXAMPLES.find((e) => e.id === "e7")!.view;

  it("finds the line or field a path is in", () => {
    expect(ownerOf(e7, "r.3.h.f2")).toMatchObject({ kind: "line", id: "r.3", number: 3 });
    expect(ownerOf(e7, "fl.r4.p2")).toMatchObject({ kind: "field", id: "fl" });
    expect(ownerOf(e7, "x.1")).toBeNull();
  });

  it("moves a note with a target to it, and keeps one without as a field", () => {
    const { notes, fields } = placeNotes(e7);
    expect(notes.get("r.3")?.map((n) => n.id)).toEqual(["n"]);
    expect(fields.map((f) => f.id)).not.toContain("n");
    expect(placeNotes({ ...e7, fields: [{ kind: "notat", id: "n", column: "høyre", text: "a", at: "z.1" }] }).fields).toHaveLength(1);
  });

  it("has two columns only when both have something", () => {
    expect(columnsOf(e7.fields)?.left.map((f) => f.id)).toEqual(["r", "fl"]);
    expect(columnsOf(e7.fields.filter((f) => f.column === "venstre"))).toBeNull();
  });

  const stretch = (from: number | null, to: number | null, openFrom: boolean, openTo: boolean) => ({ from, to, openFrom, openTo });
  const dots = (intervals: ReturnType<typeof stretch>[], points: { x: number; label: string; open: boolean }[] = []) =>
    Object.fromEntries(numberLine({ kind: "tallinje", id: "t", column: "høyre", points, intervals }).marks.map((m) => [m.x, m.open ? "open" : "filled"]));

  it("fills a number line's dot when any stretch holds the number, in either order", () => {
    // (0, 1] ∪ (1, 2): 1 is in the set.
    const union = [stretch(0, 1, true, false), stretch(1, 2, true, true)];
    expect(dots(union)).toEqual({ 0: "open", 1: "filled", 2: "open" });
    expect(dots([...union].reverse())).toEqual({ 0: "open", 1: "filled", 2: "open" });
    // (0, 1) ∪ (1, 2): it isn't.
    expect(dots([stretch(0, 1, true, true), stretch(1, 2, true, true)])[1]).toBe("open");
    // Inside one stretch and an excluded end of another.
    expect(dots([stretch(0, 2, false, false), stretch(1, 3, true, true)])[1]).toBe("filled");
    expect(dots([stretch(null, 1, true, true), stretch(1, null, true, true)])[1]).toBe("open");
  });

  it("lets a point add its number to the set, keep its own label, and mark a hole inside a stretch", () => {
    expect(dots([stretch(0, 1, true, true)], [{ x: 1, label: "1", open: false }])[1]).toBe("filled");
    expect(dots([stretch(0, 1, true, false)], [{ x: 1, label: "1", open: true }])[1]).toBe("filled");
    expect(dots([stretch(0, 2, true, true)], [{ x: 1, label: "1", open: true }])[1]).toBe("open");
    const line = numberLine({ kind: "tallinje", id: "t", column: "høyre", points: [{ x: 1.5, label: "\\sqrt{2}", open: true }], intervals: [stretch(1.5, 2, false, true)] });
    expect(line.marks[0]).toMatchObject({ label: "\\sqrt{2}", open: false });
  });

  it("stacks each column on its own, once every field has a height", () => {
    const fields = e7.fields.filter((f) => f.id !== "n");
    const heights = Object.fromEntries(fields.map((f, i) => [f.id, 100 + i]));
    const rows = columnRows(fields, heights)!;
    expect(rows.get("r")).toEqual({ start: 1, span: 100 + FIELD_GAP });
    expect(rows.get("fl")).toEqual({ start: 101 + FIELD_GAP, span: 101 });
    expect(rows.get("q")).toEqual({ start: 1, span: 102 + FIELD_GAP });
    expect(columnRows(fields, { r: 100 })).toBeNull();
    expect(columnRows([{ ...fields[0], id: "constructor" }], {})).toBeNull();
  });

  it("places a number line's ends in order, with room beyond them", () => {
    const line = numberLine({ kind: "tallinje", id: "t", column: "høyre", points: [], intervals: [{ from: 1.5, to: null, openFrom: false, openTo: true }] });
    expect(line.marks).toEqual([{ x: 1.5, at: 50, open: false, label: "1{,}5" }]);
    expect(line.stretches[0]).toMatchObject({ from: 50, to: 100, unboundedTo: true });
  });
});

describe("what the student types in a gap", () => {
  it("reads CAS syntax, a keyboard's signs and a decimal comma", () => {
    expect(gapExpression(" x² · e^x ")).toBe("x^2 · e^x");
    expect(gapExpression("0,80")).toBe("0.80");
    expect(gapExpression("−1,5")).toBe("−1.5");
    expect(gapExpression("f(1,2)")).toBe("f(1,2)");
    expect(gapPreview("ln(5)/2")).toContain("\\frac");
    expect(gapPreview("0,8")).toBe("0{,}8");
  });

  it("reads the board's role names, and nothing it can't check", () => {
    expect(gapPreview("indre*2", ["indre", "indre'"])).not.toBeNull();
    expect(gapPreview("indre*2")).toBeNull();
    expect(gapPreview("x^2*(")).toBeNull();
    expect(gapPreview("a:=2")).toBeNull();
  });
});
