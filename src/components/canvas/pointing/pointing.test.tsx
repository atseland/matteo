// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lineView, type BoardView } from "@/lib/board/content";
import { tavlepekingSchema } from "@/lib/board/pointing/schema";
import { pointTree } from "@/lib/board/pointing/tree";
import { addressLine } from "@/lib/board/terms";
import { Canvas } from "../Canvas";
import { EXAMPLES } from "../examples";
import type { Rect } from "../geometry";
import { emptyAt, hitScene, lassoScene, type Scene } from "./hit";
import { plotAttributes } from "./plot";
import { Pointing, type PointSelection } from "./Pointing";

const view = (id: string) => EXAMPLES.find((e) => e.id === id)!.view;
const box = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Line 2 of E1 (f′(x) = 2x·eˣ) as boxes: the small exponent sits up beside its e. */
const BOXES: Record<string, Rect> = {
  e: box(0, 0, 400, 200),
  r: box(0, 260, 400, 100),
  "e.1": box(20, 40, 160, 30),
  "e.2": box(20, 100, 160, 30),
  "e.2.v": box(20, 100, 40, 30),
  "e.2.h": box(80, 100, 100, 30),
  "e.2.h.f1-2": box(80, 100, 40, 30),
  "e.2.h.f1": box(80, 100, 20, 30),
  "e.2.h.f2": box(100, 100, 20, 30),
  "e.2.h.f3": box(120, 95, 30, 35),
  "e.2.h.f3.e": box(140, 95, 6, 12),
  "r.1": box(20, 300, 200, 30),
};

const sceneOf = (paths: string[], tree = pointTree(view("e1"))): Scene => ({
  targets: paths.map((p) => ({ path: p, box: BOXES[p], leaf: !tree.nodes.get(p)!.children.some((c) => paths.includes(c)) })),
  anchors: paths.filter((p) => tree.nodes.get(p)!.kind === "linje").map((p) => ({ path: p, box: BOXES[p] })),
  fields: ["e", "r"].map((p) => ({ path: p, box: BOXES[p] })),
  notes: [],
});
const LINE_2 = ["e.2", "e.2.v", "e.2.h", "e.2.h.f1-2", "e.2.h.f1", "e.2.h.f2", "e.2.h.f3", "e.2.h.f3.e"];

describe("hit-testing", () => {
  const scene = sceneOf([...LINE_2, "e.1", "r.1"]);
  const hit = (x: number, y: number, kind: "mouse" | "touch" = "mouse") => {
    const h = hitScene(scene, { x, y }, kind);
    return h?.kind === "target" ? h.path : (h?.paths[0] ?? null);
  };

  it("takes the smallest term under the pointer", () => {
    expect(hit(85, 115)).toBe("e.2.h.f1");
    expect(hit(143, 100)).toBe("e.2.h.f3.e");
    // The e of eˣ has no element of its own: what is under it is the power.
    expect(hit(128, 120)).toBe("e.2.h.f3");
  });

  it("gives a small leaf a minimum hit box: a finger beside an exponent gets it, a mouse only on a near miss", () => {
    // 6 px right of the exponent.
    expect(hit(152, 101, "touch")).toBe("e.2.h.f3.e");
    expect(hit(147, 101, "mouse")).toBe("e.2.h.f3.e");
    // Further out than its minimum box: what is under the finger is the right side.
    expect(hit(158, 101, "touch")).toBe("e.2.h");
    // A finger on the x beside it still gets the x.
    expect(hit(110, 115, "touch")).toBe("e.2.h.f2");
    expect(hit(90, 115, "touch")).toBe("e.2.h.f1");
  });

  it("takes the nearest within reach, and beyond it says where in the empty space", () => {
    expect(hit(80, 136, "mouse")).toBe("e.2.h.f1");
    const empty = hitScene(scene, { x: 300, y: 112 }, "touch");
    expect(empty).toEqual({ kind: "empty", paths: ["e.2"], direction: "høyre", rel: { fx: 0.75, fy: 0.56 } });
    // Between the two fields, both are named.
    expect(emptyAt(scene, { x: 60, y: 230 })).toMatchObject({ paths: ["r.1", "e"], direction: "over" });
    expect(emptyAt({ ...scene, anchors: [] }, { x: 1, y: 1 })).toBeNull();
  });

  it("takes with a lasso what is at least half inside, joined into what it makes up", () => {
    const tree = pointTree(view("e1"));
    const scene = sceneOf(LINE_2);
    expect(lassoScene(scene, tree, box(78, 90, 44, 50))).toEqual(["e.2.h.f1-2"]);
    // Round the x and the exponent alone; the power is only taken when its base is circled too.
    expect(lassoScene(scene, tree, box(98, 90, 60, 18))).toEqual(["e.2.h.f3.e"]);
    expect(lassoScene(scene, tree, box(98, 90, 54, 50))).toEqual(["e.2.h.f2", "e.2.h.f3"]);
    expect(lassoScene(scene, tree, box(0, 80, 300, 80))).toEqual(["e.2"]);
    expect(lassoScene(scene, tree, box(300, 80, 50, 50))).toEqual([]);
  });
});

/* ── The component ──────────────────────────────────────── */

let frames: FrameRequestCallback[] = [];
let boxes: Record<string, Rect> = {};

beforeEach(() => {
  frames = [];
  boxes = { ...BOXES };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames[id - 1] = () => {};
  });
  // jsdom has no layout: the stage starts at the corner, and what has a box here is drawn.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches(".peking-scene, .lerret")) return new DOMRect(0, 0, 400, 600);
    const key = this.getAttribute("data-t") ?? this.getAttribute("data-obj") ?? (this.matches("svg[data-plot]") ? "plot" : "");
    const r = Object.hasOwn(boxes, key) ? boxes[key] : null;
    return r ? new DOMRect(r.x, r.y, r.w, r.h) : new DOMRect(0, 0, 0, 0);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function paint() {
  for (let round = 0; round < 6 && frames.length; round++) {
    const due = frames;
    frames = [];
    act(() => due.forEach((f) => f(0)));
  }
}

const STEP = "00000000-0000-4000-8000-000000000004";

function board(id = "e1", extra: { onGapActivate?: () => void; graph?: boolean; area?: Rect } = {}) {
  const points: (PointSelection | null)[] = [];
  const element = (v: BoardView) => (
    <Pointing view={v} version={4} stepId={STEP} onPoint={(s) => points.push(s)}>
      <Canvas
        view={v}
        onGapActivate={extra.onGapActivate}
        renderGraph={extra.graph ? (f) => <svg viewBox="0 0 400 240" {...plotAttributes(f.id, extra.area ?? box(0, 0, 400, 240))} /> : undefined}
      />
    </Pointing>
  );
  const rendered = render(element(view(id)));
  paint();
  const stage = rendered.container.querySelector<HTMLElement>(".peking-scene")!;
  const pointer = (x: number, y: number, type = "mouse") => ({ clientX: x, clientY: y, pointerType: type, pointerId: 1, isPrimary: true, button: 0 });
  return {
    ...rendered,
    points,
    stage,
    update: (v: BoardView) => rendered.rerender(element(v)),
    last: () => points.at(-1)!,
    tap(x: number, y: number, type = "mouse", on: Element = stage) {
      fireEvent.pointerDown(on, pointer(x, y, type));
      fireEvent.pointerUp(on, pointer(x, y, type));
      paint();
    },
    drag(from: [number, number], to: [number, number], type = "mouse") {
      fireEvent.pointerDown(stage, pointer(...from, type));
      fireEvent.pointerMove(stage, { ...pointer(...to, type), buttons: 1 });
      fireEvent.pointerUp(stage, pointer(...to, type));
      paint();
    },
    hover(x: number, y: number) {
      fireEvent.pointerMove(stage, { ...pointer(x, y), button: -1, buttons: 0 });
      paint();
    },
    drawn: (kind: string) => rendered.container.querySelectorAll(`[data-peking="${kind}"]`).length,
  };
}

const said = () => screen.getByTestId("peking-sagt").textContent;

describe("pointing at the board", () => {
  it("gives the smallest term a tap hits, ringed and said at once, as a pointing the server takes", () => {
    const b = board();
    b.tap(143, 100);
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f3.e"], hit: "e.2.h.f3.e", via: "mus", label: "eksponenten x i linje 2 på arket ditt" });
    expect(b.last().pointing).toEqual({ kind: "pointer", target: "tavle2", versjon: 4, steg: STEP, mål: [{ id: "e", sti: "e.2.h.f3.e" }], rel: { fx: 0.5, fy: 0.417 } });
    expect(tavlepekingSchema.safeParse(b.last().pointing).success).toBe(true);
    expect(said()).toBe("Du peker på eksponenten x i linje 2 på arket ditt.");
    expect(b.drawn("selected")).toBe(1);
  });

  it("widens on another tap in the same place, and offers the chain and the neighbours as chips", () => {
    const b = board();
    b.tap(85, 115);
    b.tap(86, 115);
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f1-2"], hit: "e.2.h.f1" });
    b.tap(86, 115);
    expect(b.last().paths).toEqual(["e.2.h"]);
    const up = within(screen.getByRole("group", { name: "Utvid valget" })).getAllByRole("button");
    expect(up.map((c) => c.getAttribute("data-chip"))).toEqual(["e.2.h.f1", "e.2.h.f1-2", "e.2.h", "e.2", "e"]);
    expect(up[2].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(up[1]);
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f1-2"], via: "brikke" });
    // Down and sideways, for a tap that landed on the parent or the neighbour.
    fireEvent.click(within(screen.getByRole("group", { name: "Ved siden av" })).getByRole("button"));
    expect(b.last().paths).toEqual(["e.2.h.f3"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Inni det du peker på" })).getByRole("button"));
    expect(b.last().paths).toEqual(["e.2.h.f3.e"]);
    fireEvent.click(screen.getByRole("button", { name: "Slutt å peke" }));
    expect(b.last()).toBeNull();
  });

  it("says where in empty space", () => {
    const b = board();
    b.tap(300, 112);
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "e", sti: "e.2" }], retning: "høyre" });
    expect(b.last().label).toBe("tom plass til høyre for linje 2 på arket ditt");
  });

  it("outlines what a mouse would choose, and sends nothing for it", () => {
    const b = board();
    b.hover(85, 115);
    expect(b.drawn("hover")).toBe(1);
    fireEvent.pointerLeave(b.stage);
    paint();
    expect(b.drawn("hover")).toBe(0);
    expect(b.points).toEqual([]);
  });

  it("leaves the gap's box alone: it hands the chat input the gap", () => {
    const activate = vi.fn();
    const b = board("e1", { onGapActivate: activate });
    const gap = screen.getByRole("button", { name: /^Luka i linje 3/ });
    b.tap(85, 115, "mouse", gap);
    expect(b.points).toEqual([]);
    fireEvent.click(gap);
    expect(activate).toHaveBeenCalled();
  });

  it("takes a lasso from a mouse drag; a finger's drag scrolls until «Marker» is on", () => {
    const b = board();
    b.drag([78, 90], [122, 140]);
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f1-2"], via: "lasso" });
    b.points.length = 0;
    b.drag([0, 80], [300, 160], "touch");
    expect(b.points).toEqual([]);
    const marker = screen.getByRole("button", { name: "Marker" });
    fireEvent.click(marker);
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    b.drag([98, 90], [152, 140], "touch");
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f2", "e.2.h.f3"], via: "lasso" });
    expect(b.last().label).toBe("x og e opphøyd i x i linje 2 på arket ditt");
    // One lasso at a time: the finger scrolls again.
    expect(marker.getAttribute("aria-pressed")).toBe("false");
  });

  it("marks one thing after another with taps under «Marker», and points when told to", () => {
    const b = board();
    const marker = screen.getByRole("button", { name: "Marker" });
    fireEvent.click(marker);
    b.tap(85, 115, "touch");
    b.tap(143, 100, "touch");
    expect(b.points).toEqual([]);
    expect(b.drawn("marked")).toBe(2);
    // The finger may scroll again once taps are what marks.
    expect(b.container.querySelector(".peking")!.hasAttribute("data-basket")).toBe(true);
    // Again takes it off.
    b.tap(85, 115, "touch");
    expect(b.drawn("marked")).toBe(1);
    b.tap(85, 115, "touch");
    fireEvent.click(screen.getByRole("button", { name: "Pek på de 2 merkede" }));
    paint();
    expect(b.last().paths).toEqual(["e.2.h.f3.e", "e.2.h.f1"]);
    expect(marker.getAttribute("aria-pressed")).toBe("false");
  });

  it("offers what lies close to a tap under «Marker» as choices to tick", () => {
    const b = board();
    fireEvent.click(screen.getByRole("button", { name: "Marker" }));
    b.tap(143, 100, "touch");
    const here = within(screen.getByRole("group", { name: "Her du trykket" }));
    const chips = here.getAllByRole("button");
    expect(chips.map((c) => c.getAttribute("data-chip")).slice(0, 2)).toEqual(["e.2.h.f3.e", "e.2.h.f3"]);
    expect(chips[0].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chips[1]);
    fireEvent.click(here.getAllByRole("button")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Pek på den merkede" }));
    expect(b.last().paths).toEqual(["e.2.h.f3"]);
  });

  it("forgets a pointing whose target the board took away or rewrote, and tells the caller", () => {
    const b = board();
    const v = view("e1");
    b.tap(85, 115);
    // The same board drawn again keeps it.
    b.update(structuredClone(v));
    paint();
    expect(b.points).toHaveLength(1);
    // The same path with other maths is not what was pointed at.
    const rewritten = structuredClone(v);
    const field = rewritten.fields.find((f) => f.id === "e");
    if (field?.kind === "elevarbeid") {
      const other = addressLine("e.2", "f'(x)=7*x*e^x");
      if (other.ok) field.lines[1] = lineView(other.line, { role: "elev", check: "feil" });
    }
    b.update(rewritten);
    paint();
    expect(b.points).toHaveLength(2);
    expect(b.last()).toBeNull();
    // And it doesn't come back with the old maths.
    b.update(v);
    paint();
    expect(b.points).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Slutt å peke" })).toBeNull();
  });

  it("takes a tap on an axis's numbers as the graph, not a spot in the plot", () => {
    boxes = { g: box(0, 0, 400, 240), plot: box(0, 0, 400, 240) };
    const b = board("e3", { graph: true, area: box(40, 0, 360, 200) });
    b.tap(10, 100);
    expect(b.last().pointing.plan).toBeUndefined();
    expect(b.last().pointing.mål).toEqual([{ id: "g" }]);
    b.tap(200, 230);
    expect(b.last().pointing.plan).toBeUndefined();
    // Inside the plot, with the size it was measured on.
    b.tap(130, 100);
    expect(b.last().pointing.plan).toMatchObject({ graf: "g", x: 1, y: 3, flate: { b: 360, h: 200 } });
  });

  it("lets each of the objects crowding a spot in a graph be chosen", () => {
    boxes = { g: box(0, 0, 400, 240), plot: box(0, 0, 400, 240) };
    const v = view("e3");
    const crowded: BoardView = {
      ...v,
      fields: v.fields.map((f) => (f.kind === "graf" ? { ...f, objects: [...f.objects, { kind: "punkt" as const, id: "A", x: 2.1, y: 4 }] } : f)),
    };
    const b = board("e3", { graph: true });
    b.update(crowded);
    paint();
    b.tap(201, 80);
    expect(b.last().pointing.mål).toEqual([{ id: "g", sti: "g.H" }]);
    // Every target is offered once, whichever row offers it.
    const offeredOnce = () => {
      const chips = [...b.container.querySelectorAll(".peking-linje [data-chip]")].map((c) => c.getAttribute("data-chip"));
      expect(chips).toEqual([...new Set(chips)]);
      return chips;
    };
    expect(offeredOnce()).toEqual(["g.H", "g.A", "g.f", "g"]);
    // The whole graph is one of them, in the same row; picked, what is inside it is offered there already.
    expect(screen.queryByRole("group", { name: "Utvid valget" })).toBeNull();
    fireEvent.click(b.container.querySelector('[aria-label="Her du trykket"] [data-chip="g"]')!);
    expect(offeredOnce()).toEqual(["g.H", "g.A", "g.f", "g"]);
    b.tap(201, 80);
    fireEvent.click(within(screen.getByRole("group", { name: "Her du trykket" })).getByRole("button", { name: /^punktet A/ }));
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g", sti: "g.A" }], plan: { graf: "g", x: 2.01, y: 4, flate: { b: 400, h: 240 } } });
    // Under «Marker» a spot in the plane is kept as a spot.
    fireEvent.click(screen.getByRole("button", { name: "Marker" }));
    b.tap(100, 20);
    fireEvent.click(screen.getByRole("button", { name: "Pek på den merkede" }));
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g" }], plan: { graf: "g", x: 1, y: 5.5 } });
  });

  it("is a tap only when short and still", () => {
    const b = board();
    fireEvent.pointerDown(b.stage, { clientX: 85, clientY: 115, pointerType: "touch", pointerId: 1, isPrimary: true, button: 0 });
    fireEvent.pointerCancel(b.stage, { pointerId: 1 });
    fireEvent.pointerUp(b.stage, { clientX: 85, clientY: 115, pointerType: "touch", pointerId: 1, isPrimary: true });
    expect(b.points).toEqual([]);
  });

  it("drops a pointing whose target has left the board, and says new marks aloud", () => {
    const b = board();
    expect(screen.getByTestId("peking-merker").textContent).toBe("");
    b.tap(85, 115);
    const v = view("e1");
    b.update({ ...v, fields: v.fields.filter((f) => f.id !== "e"), marks: [] });
    paint();
    expect(screen.queryByRole("button", { name: "Slutt å peke" })).toBeNull();
    b.update({ ...v, marks: [...v.marks, { kind: "ring", id: "ny", target: "e.3", byCode: true }] });
    expect(screen.getByTestId("peking-merker").textContent).toContain("Linje 3 i arbeidet ditt er ringet inn: den holder ikke.");
  });

  it("keeps the canvas as it is when pointing is switched off, and takes nothing then", () => {
    const points: unknown[] = [];
    const v = view("e1");
    const element = (disabled: boolean) => (
      <Pointing view={v} version={1} stepId={STEP} onPoint={(s) => points.push(s)} disabled={disabled}>
        <Canvas view={v} />
      </Pointing>
    );
    const rendered = render(element(false));
    const canvas = rendered.container.querySelector(".lerret");
    rendered.rerender(element(true));
    expect(rendered.container.querySelector(".lerret")).toBe(canvas);
    expect(screen.queryByRole("tree")).toBeNull();
    const stage = rendered.container.querySelector(".peking-scene")!;
    fireEvent.pointerDown(stage, { clientX: 85, clientY: 115, pointerId: 1, isPrimary: true, button: 0 });
    fireEvent.pointerUp(stage, { clientX: 85, clientY: 115, pointerId: 1, isPrimary: true, button: 0 });
    expect(points).toEqual([]);
  });

  it("keeps the focus with a chip that moves, and gives it back to the board when the bar closes", () => {
    const b = board();
    b.tap(85, 115);
    b.tap(86, 115);
    const beside = within(screen.getByRole("group", { name: "Ved siden av" })).getByRole("button");
    act(() => beside.focus());
    fireEvent.click(beside);
    expect(document.activeElement!.getAttribute("data-chip")).toBe("e.2.h.f3");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(b.last()).toBeNull();
    expect(document.activeElement!.getAttribute("role")).toBe("treeitem");
  });

  it("takes a tap in a plot as a spot in the plane", () => {
    boxes = { g: box(0, 0, 400, 240), plot: box(0, 0, 400, 240) };
    const b = board("e3", { graph: true });
    // 100 px per unit of x, 40 per unit of y, from the top: the hole is at (2, 4).
    b.tap(201, 81);
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g", sti: "g.H" }], plan: { graf: "g", x: 2.01, y: 3.975 } });
    expect(b.last().label).toBe("hullet H i grafen");
    b.tap(100, 118);
    expect(b.last().label).toBe("grafen til f ved x ≈ 1");
    b.tap(100, 20);
    expect(b.last().pointing.mål).toEqual([{ id: "g" }]);
    expect(b.drawn("selected")).toBe(1);
  });
});

describe("pointing with the keyboard", () => {
  const press = (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key });
    paint();
  };
  const focused = () => document.activeElement!.getAttribute("data-node");
  const enterTree = () => {
    const tree = screen.getByRole("tree", { name: "Pek på tavla med tastaturet" });
    const stops = tree.querySelectorAll('[role="treeitem"][tabindex="0"]');
    expect(stops).toHaveLength(1);
    act(() => (stops[0] as HTMLElement).focus());
    paint();
    return tree;
  };

  it("is one tab stop that walks fields, lines and terms, each named in words", () => {
    const b = board();
    const tree = enterTree();
    expect(focused()).toBe("e");
    expect(b.drawn("focus")).toBe(1);
    press("ArrowDown");
    press("ArrowRight");
    expect(focused()).toBe("e.2");
    expect(document.activeElement!.getAttribute("aria-label")).toBe(
      "linje 2 på arket ditt: f derivert av x er lik 2 x ganger e opphøyd i x, sjekket: holder ikke. Linje 2 i arbeidet ditt er ringet inn: den holder ikke.",
    );
    press("ArrowDown");
    press("ArrowRight");
    press("ArrowDown");
    expect(focused()).toBe("e.2.h.f1-2");
    expect(document.activeElement!.getAttribute("aria-label")).toContain("uttrykket 2 x, rolle u derivert i linje 2 på arket ditt");
    press("Enter");
    expect(b.last()).toMatchObject({ paths: ["e.2.h.f1-2"], via: "tastatur" });
    expect(b.last().pointing.rel).toBeUndefined();
    press("ArrowUp");
    expect(focused()).toBe("e.2.h");
    expect(tree.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    press("Escape");
    expect(b.last()).toBeNull();
  });

  it("marks several with the space bar, as a lasso does", () => {
    const b = board();
    enterTree();
    press("ArrowDown");
    press("ArrowDown");
    press(" ");
    press("ArrowRight");
    press(" ");
    expect(b.drawn("marked")).toBeGreaterThan(0);
    press("Enter");
    expect(b.last().paths).toEqual(["e.1.v", "e.1.h"]);
  });

  it("goes between rows up and down in a table", () => {
    boxes = {};
    board("e3");
    enterTree();
    // Fields: the graph, the table, the calculation.
    press("ArrowRight");
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowRight");
    expect(focused()).toBe("t.r1.c1");
    press("ArrowDown");
    expect(focused()).toBe("t.r2.c1");
    press("ArrowUp");
    press("ArrowUp");
    expect(focused()).toBe("t.r1");
  });

  it("points at the empty space on a side of what it stands on, with Shift and an arrow", () => {
    const b = board();
    enterTree();
    press("ArrowDown");
    press("ArrowRight");
    press("ArrowDown");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", shiftKey: true });
    paint();
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "e", sti: "e.2" }], retning: "høyre" });
    expect(b.last()).toMatchObject({ via: "tastatur", label: "tom plass til høyre for linje 2 på arket ditt" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    expect(b.last().pointing.retning).toBe("over");
  });

  it("moves a marker off the curve into the plane, and points at a spot there", () => {
    const b = board("e3");
    enterTree();
    press("Enter");
    for (let i = 0; i < 5; i++) press("ArrowLeft");
    for (let i = 0; i < 2; i++) {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
      paint();
    }
    expect(said()).toBe("x = 1,5, y = 5: i planet");
    press("ArrowLeft");
    press("ArrowDown");
    expect(said()).toBe("x = 1,4, y = 4,85: i planet");
    press("Enter");
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g" }], plan: { graf: "g", x: 1.4, y: 4.85 } });
  });

  it("leaves the curve from a hole at the hole's height", () => {
    board("e3");
    enterTree();
    press("Enter");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    paint();
    expect(said()).toBe("x = 2, y = 4,75: i planet");
  });

  it("puts a free marker in a graph with no curve, and points at a curve it can't work out as a whole", () => {
    const v = view("e3");
    const bare = (objects: Extract<BoardView["fields"][number], { kind: "graf" }>["objects"]): BoardView => ({
      ...v,
      marks: [],
      fields: v.fields.map((f) => (f.kind === "graf" ? { ...f, objects } : f)),
    });
    const b = board("e3");
    b.update(bare([]));
    enterTree();
    press("Enter");
    press("Enter");
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g" }], plan: { graf: "g", x: 2, y: 3 } });
    press("Escape");
    b.update(bare([{ kind: "kurve", id: "hh", giac: "f'(x)", label: "hh" }]));
    paint();
    press("ArrowDown");
    press("Enter");
    expect(b.last().pointing.mål).toEqual([{ id: "g", sti: "g.hh" }]);
    expect(b.last().pointing.plan).toBeUndefined();
  });

  it("drops its marker when the board takes the graph away", () => {
    const b = board("e3");
    enterTree();
    press("Enter");
    const v = view("e3");
    b.update({ ...v, marks: [], fields: v.fields.filter((f) => f.id !== "g") });
    paint();
    expect(b.drawn("focus")).toBeLessThanOrEqual(1);
    expect(screen.queryByText(/Markøren:/)).toBeNull();
    // The keys walk the tree again.
    act(() => (screen.getByRole("tree").querySelector('[tabindex="0"]') as HTMLElement).focus());
    press("ArrowRight");
    expect(focused()).toBe("r");
  });

  it("puts a marker on a graph's curve, moves it along, and points where it stands", () => {
    const b = board("e3");
    enterTree();
    press("Enter");
    expect(said()).toContain("x = 2: et hull i kurven");
    for (let i = 0; i < 5; i++) press("ArrowLeft");
    expect(said()).toBe("x ≈ 1,5: f(x) ≈ 3,5");
    press("Enter");
    expect(b.last().pointing).toMatchObject({ mål: [{ id: "g", sti: "g.f" }], plan: { graf: "g", x: 1.5, y: 3.5 } });
    expect(b.last().via).toBe("tastatur");
  });
});

describe("where the bar stands", () => {
  it("is docked where the caller says, outside the board, and works from there", () => {
    const dock = document.createElement("div");
    document.body.append(dock);
    const points: (PointSelection | null)[] = [];
    const v = view("e1");
    const rendered = render(
      <Pointing view={v} version={1} stepId={STEP} onPoint={(s) => points.push(s)} dock={dock}>
        <Canvas view={v} />
      </Pointing>,
    );
    paint();
    expect(rendered.container.querySelector(".peking-linje")).toBeNull();
    expect(dock.querySelector(".peking-linje")).not.toBeNull();
    const stage = rendered.container.querySelector(".peking-scene")!;
    const at = { clientX: 85, clientY: 115, pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 };
    fireEvent.pointerDown(stage, at);
    fireEvent.pointerUp(stage, at);
    paint();
    fireEvent.click(within(dock).getByRole("button", { name: "Slutt å peke" }));
    expect(points.at(-1)).toBeNull();
    rendered.unmount();
    expect(dock.childElementCount).toBe(0);
    dock.remove();
  });

  it("waits for a dock that isn't there yet, rather than standing over the board", () => {
    const v = view("e1");
    const rendered = render(
      <Pointing view={v} version={1} stepId={STEP} onPoint={() => {}} dock={null}>
        <Canvas view={v} />
      </Pointing>,
    );
    expect(rendered.container.querySelector(".peking-linje")).toBeNull();
  });
});

describe("the pointing's styles", () => {
  const css = readFileSync(path.join(import.meta.dirname, "pointing.css"), "utf8");

  it("writes no red and no colour of its own, and gives every button a 44 px target", () => {
    expect(css).not.toMatch(/--error|#[0-9a-f]{3,6}\b/i);
    const chip = css.slice(css.indexOf(".peking-brikke {"));
    expect(chip.slice(0, chip.indexOf("}"))).toMatch(/min-width: 44px;\s*min-height: 44px/);
  });

  it("never lays the bar over the board, and wraps its chips so none runs off the side", () => {
    expect(css).not.toMatch(/position: (sticky|fixed)/);
    expect(css).not.toContain("flex-wrap: nowrap");
    expect(css).toMatch(/\.peking-rad \{[^}]*flex-wrap: wrap;/);
  });

  it("offers «Marker» to a mouse too: marking must not need a drag", () => {
    expect(css).not.toMatch(/\.peking-marker \{ display: none; \}/);
  });

  it("rings the keyboard's focus with 3 px, and lets no formula scroll while «Marker» is on", () => {
    expect(css).toMatch(/\.peking-focus \{[^}]*stroke-width: 3;/);
    expect(css).toContain(".peking[data-marking]:not([data-basket]) .peking-scene * { touch-action: none; }");
  });
});
