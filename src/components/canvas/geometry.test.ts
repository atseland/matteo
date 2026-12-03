import { describe, expect, it } from "vitest";
import type { MarkView } from "@/lib/board/content";
import { arrowHead, badgeAt, BADGE_RADIUS, connectorPath, ringBox, ringPath, routeArrow, union, type Rect } from "./geometry";
import { gapExpression, gapPreview } from "./gap-preview";
import { columnsOf, ownerOf, placeNotes } from "./layout";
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
    expect(union([rect(0, 0, 0, 0)])).toBeNull();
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
