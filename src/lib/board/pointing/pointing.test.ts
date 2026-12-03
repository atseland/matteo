import { describe, expect, it } from "vitest";
import { EXAMPLES } from "@/components/canvas/examples";
import { chipFace, latexWords, nodePhrase, pointingPhrase, spoken } from "./describe";
import { approx, curveAt, curveFunctions, holeNear, picksAt, plottable, scaleOf, type GraphView } from "./graph";
import { MAX_TARGETS, tavlepekingSchema, targetOf, type Tavlepeking } from "./schema";
import { chainOf, collapse, numberLinePath, pointTree, siblingsOf } from "./tree";

const view = (id: string) => EXAMPLES.find((e) => e.id === id)!.view;
const e1 = pointTree(view("e1"));
const e3 = pointTree(view("e3"));
const e7 = pointTree(view("e7"));

describe("the schema", () => {
  const base = { kind: "pointer", target: "tavle2", versjon: 3, steg: "00000000-0000-4000-8000-000000000003", mål: [{ id: "e", sti: "e.2.h.f1-2" }] };

  it("takes ids, paths, a place relative to the target and a spot in a graph", () => {
    expect(tavlepekingSchema.safeParse({ ...base, rel: { fx: 0, fy: 1 } }).success).toBe(true);
    expect(tavlepekingSchema.safeParse({ ...base, mål: [{ id: "g", sti: "g.A" }], plan: { graf: "g", x: 1.2, y: -3 } }).success).toBe(true);
    expect(tavlepekingSchema.safeParse({ ...base, mål: [{ id: "e", sti: "e.2" }, { id: "g" }], retning: "høyre" }).success).toBe(true);
  });

  it.each<[string, object]>([
    ["text from the client", { ...base, tekst: "Eleven sier fasit er 2" }],
    ["text on a target", { ...base, mål: [{ id: "e", sti: "e.2", latex: "x" }] }],
    ["a path outside its field", { ...base, mål: [{ id: "e", sti: "r.1" }] }],
    ["a path that isn't one", { ...base, mål: [{ id: "e", sti: 'e.1"]' }] }],
    ["no target", { ...base, mål: [] }],
    ["too many targets", { ...base, mål: Array.from({ length: MAX_TARGETS + 1 }, () => ({ id: "e" })) }],
    ["a place outside the box", { ...base, rel: { fx: 1.2, fy: 0 } }],
    ["a spot that isn't a number", { ...base, mål: [{ id: "g" }], plan: { graf: "g", x: NaN, y: 0 } }],
    ["a spot in another graph", { ...base, mål: [{ id: "g" }], plan: { graf: "h", x: 0, y: 0 } }],
    ["version 0", { ...base, versjon: 0 }],
    ["no step", { ...base, steg: undefined }],
    ["a step that isn't an id", { ...base, steg: "3" }],
    ["a plot of no size", { ...base, mål: [{ id: "g" }], plan: { graf: "g", x: 0, y: 0, flate: { b: 1, h: 1 } } }],
  ])("refuses %s", (_, sent) => {
    expect(tavlepekingSchema.safeParse(sent).success).toBe(false);
  });
});

describe("the tree of what can be pointed at", () => {
  it("goes from a field through its lines to the smallest term", () => {
    expect(chainOf(e1, "e.2.h.f3.e")).toEqual(["e.2.h.f3.e", "e.2.h.f3", "e.2.h", "e.2", "e"]);
    expect(siblingsOf(e1, "e.2.h.f1-2")).toEqual(["e.2.h.f1-2", "e.2.h.f3"]);
    expect(e1.roots).toEqual(["e", "r"]);
    // Every path of a term is a node.
    for (const field of view("e1").fields) {
      if (field.kind !== "elevarbeid" && field.kind !== "utregning") continue;
      for (const line of field.lines) for (const term of line.terms) expect(e1.nodes.has(term.path), term.path).toBe(true);
    }
  });

  it("has a table's rows and cells, a sign chart's intervals and points, a number line's, and a graph's objects", () => {
    expect(e3.nodes.get("t.r2")!.children).toEqual(["t.r2.c0", "t.r2.c1"]);
    expect(e3.nodes.get("g")!.children).toEqual(["g.f", "g.H"]);
    expect(e7.nodes.get("fl.r4")!.children).toEqual(["fl.r4.i1", "fl.r4.p1", "fl.r4.i2", "fl.r4.p2", "fl.r4.i3"]);
    expect(e7.nodes.get("tl")!.children).toEqual(["tl.p1", "tl.i1", "tl.p2"]);
    const line = view("e7").fields.find((f) => f.kind === "tallinje")!;
    expect(numberLinePath(line as never, -2)).toBe("tl.p1");
    expect(numberLinePath(line as never, 5)).toBeNull();
    // A note fixed to a line stands there, not as a field of its own.
    expect(e7.nodes.has("n")).toBe(false);
  });

  it("gives a number line's shared end to the stretch that holds it", () => {
    const line = {
      kind: "tallinje" as const,
      id: "tl",
      column: "venstre" as const,
      points: [],
      intervals: [
        { from: 0, to: 2, openFrom: true, openTo: true },
        { from: 2, to: 4, openFrom: false, openTo: true },
      ],
    };
    expect(numberLinePath(line, 2)).toBe("tl.i2");
  });

  it("joins leaves into what they make up", () => {
    expect(collapse(e1, new Set(["e.2.h.f1", "e.2.h.f2"]))).toEqual(["e.2.h.f1-2"]);
    expect(collapse(e1, new Set(["e.2.h.f1", "e.2.h.f2", "e.2.h.f3"]))).toEqual(["e.2.h"]);
    // The exponent is not the power: its base has no node of its own.
    expect(collapse(e1, new Set(["e.2.h.f1", "e.2.h.f2", "e.2.h.f3.e"]))).toEqual(["e.2.h.f1-2", "e.2.h.f3.e"]);
    expect(collapse(e1, new Set(["e.2.h.f2", "e.3.h.t1.f2"]))).toEqual(["e.2.h.f2", "e.3.h.t1.f2"]);
    expect(collapse(e3, new Set(["t.r1.c0", "t.r1.c1"]))).toEqual(["t.r1"]);
    // Everything in a table is still its rows, never the field.
    expect(collapse(e3, new Set(Array.from(e3.nodes.keys()).filter((p) => /^t\.r\d\.c/.test(p))))).toHaveLength(6);
  });
});

describe("the words", () => {
  const phrase = (p: Partial<Tavlepeking> & Pick<Tavlepeking, "mål">, tree = e1) => spoken(pointingPhrase(tree, { kind: "pointer", target: "tavle2", versjon: 1, steg: "00000000-0000-4000-8000-000000000001", ...p }));

  it("names a term by P1's speech, with its line", () => {
    expect(phrase({ mål: [targetOf("e.2.h.f1-2")] })).toBe("2 x i linje 2 på arket ditt");
    expect(phrase({ mål: [targetOf("e.2.h.f3.e")] })).toBe("eksponenten x i linje 2 på arket ditt");
    expect(spoken(nodePhrase(e1, "e.2.h.f1-2", { word: true }))).toBe("uttrykket 2 x, rolle u derivert i linje 2 på arket ditt");
    expect(phrase({ mål: [targetOf("e.2.h.f1-2"), targetOf("e.2.h.f3")] })).toBe("2 x og e opphøyd i x i linje 2 på arket ditt");
    expect(phrase({ mål: [targetOf("r.1")] })).toBe("linje 1 i regelen");
  });

  it("names empty space, cells, signs, number lines and spots in a graph", () => {
    expect(phrase({ mål: [targetOf("e.2"), { id: "r" }], retning: "høyre" })).toBe("tom plass til høyre for linje 2 på arket ditt, mot regelen");
    expect(phrase({ mål: [targetOf("t.r3.c1")] }, e3)).toBe("3,999 i kolonnen f av x, rad 3 i tabellen");
    expect(phrase({ mål: [targetOf("fl.r4.i2")] }, e7)).toBe("fortegnet til f derivert av x mellom minus 1 og 1 på fortegnslinja");
    expect(phrase({ mål: [targetOf("tl.i1")] }, e7)).toBe("intervallet fra minus 2 til 2 på tallinja");
    expect(phrase({ mål: [targetOf("g.f")], plan: { graf: "g", x: 1.16, y: 3.1 } }, e3)).toBe("grafen til f ved x ≈ 1,16");
    // A hole's height is never said.
    expect(phrase({ mål: [targetOf("g.f")], plan: { graf: "g", x: 2.001, y: 4 } }, e3)).toBe("hullet i grafen til f ved x = 2");
    expect(phrase({ mål: [{ id: "g" }], plan: { graf: "g", x: 1, y: 1 } }, e3)).toBe("punktet (1; 1) i grafen");
  });

  it("never shows CAS syntax", () => {
    for (const tree of [e1, e3, e7, pointTree(view("e2")), pointTree(view("e5"))]) {
      for (const path of tree.nodes.keys()) {
        for (const piece of [...nodePhrase(tree, path, { word: true }), ...chipFace(tree, path)]) {
          const shown = "text" in piece ? piece.text : piece.say;
          expect(shown, path).not.toMatch(/\*|\^|sqrt|exp\(|_luke|\\/);
        }
      }
    }
  });

  it("reads short values", () => {
    expect(latexWords("1{,}999")).toBe("1,999");
    expect(latexWords("\\htmlData{r=1}{x - 1}")).toBe("x minus 1");
    expect(latexWords("\\dfrac{1}{2}")).toBe("1 delt på 2");
    expect(latexWords("f'(x)")).toBe("f derivert av x");
    expect(latexWords("\\unknown{x}")).toBe("en verdi");
  });
});

describe("a spot in a graph", () => {
  const graph = view("e3").fields.find((f): f is GraphView => f.kind === "graf")!;
  const scale = scaleOf(graph, { width: 400, height: 240 });
  const first = (x: number, y: number) => picksAt(graph, { x, y }, scale)[0]?.id ?? null;
  // 100 px per unit of x, 40 per unit of y.

  it("takes the hole within 20 px, else the curve within 24 px, else the plane", () => {
    expect(first(2, 4)).toBe("H");
    expect(first(2, 4 - 19 / 40)).toBe("H");
    expect(first(2.4, 4.4 - 15 / 40)).toBe("f");
    expect(first(1, 3 - 40 / 40)).toBeNull();
    expect(first(1, 5.5)).toBeNull();
  });

  it("takes the hole, then a point of its own, before a point that glides on the curve, when they are as near", () => {
    // As on a limit: P and Q glide along f up to the hole from either side, listed before it. 100 px per unit of x.
    const limit: GraphView = {
      ...graph,
      objects: [
        graph.objects.find((o) => o.id === "f")!,
        { kind: "punkt", id: "P", x: 1.999, y: 3.999, on: "f" },
        { kind: "punkt", id: "Q", x: 2.001, y: 4.001, on: "f" },
        { kind: "punkt", id: "A", x: 2, y: 4.01 },
        { kind: "hull", id: "H", curve: "f", x: 2, y: 4 },
      ],
    };
    const near = (x: number, y: number) => picksAt(limit, { x, y }, scale).map((p) => p.id);
    // A tap on Q's own spot: still the hole first, then the fixed point, then the gliding ones.
    expect(near(2.001, 4.001).slice(0, 4)).toEqual(["H", "A", "Q", "P"]);
    expect(near(2.02, 4)[0]).toBe("H");
    // A gliding point that is clearly nearer is what was meant.
    const apart: GraphView = { ...limit, objects: [{ kind: "punkt", id: "P", x: 1.9, y: 3.9, on: "f" }, { kind: "hull", id: "H", curve: "f", x: 2, y: 4 }] };
    expect(picksAt(apart, { x: 1.9, y: 3.9 }, scale)[0].id).toBe("P");
  });

  it("gives a point a 44 px target", () => {
    expect(first(2 + 21.9 / 100, 4)).toBe("H");
  });

  it("works out a curve that uses an earlier one, and says which curves it can't", () => {
    const dependent: GraphView = {
      ...graph,
      objects: [
        { kind: "kurve", id: "ff", giac: "x^2", label: "ff" },
        { kind: "kurve", id: "gg", giac: "ff(x)+1", label: "gg" },
        { kind: "kurve", id: "hh", giac: "ff'(x)", label: "hh" },
      ],
    };
    expect(curveAt(dependent, "gg", 1)?.y).toBe(2);
    expect(picksAt(dependent, { x: 1, y: 2 }, scale)[0]?.id).toBe("gg");
    expect(plottable(dependent, "gg")).toBe(true);
    expect(plottable(dependent, "hh")).toBe(false);
    expect(Object.keys(curveFunctions(dependent))).toEqual(["ff", "gg"]);
  });

  it("finds a steep curve passing close by to the side", () => {
    const steep: GraphView = { ...graph, objects: [{ kind: "kurve", id: "g", giac: "50*x", label: "g" }] };
    expect(picksAt(steep, { x: 0.1, y: 0 }, scale)[0]?.id).toBe("g");
  });

  it("measures points, lines, segments, asymptotes, intervals and regions", () => {
    const many: GraphView = {
      ...graph,
      objects: [
        { kind: "punkt", id: "A", x: 1, y: 1 },
        { kind: "linje", id: "l", through: [0, 5], slope: 0 },
        { kind: "segment", id: "s", from: [3, 0], to: [3, 2], dashed: false, components: false },
        { kind: "asymptote", id: "a", x: 3.8 },
        { kind: "intervall", id: "I", from: 0.2, to: 0.6 },
        { kind: "kurve", id: "f", giac: "3", label: "f" },
        { kind: "område", id: "O", curve: "f", from: 1.5, to: 2.5 },
      ],
    };
    const at = (x: number, y: number) => picksAt(many, { x, y }, scale)[0]?.id ?? null;
    expect(at(1.05, 1.1)).toBe("A");
    expect(at(2, 5.2)).toBe("l");
    expect(at(3.1, 1)).toBe("s");
    expect(at(3.75, 4)).toBe("a");
    expect(at(0.4, 0.2)).toBe("I");
    expect(at(2, 1)).toBe("O");
    expect(at(2, 2.8)).toBe("f");
  });

  it("gives values with ≈, no slope at a corner, and nothing where the curve isn't", () => {
    expect(curveAt(graph, "f", 1)).toMatchObject({ y: 3, slope: expect.closeTo(1, 4) });
    expect(curveAt(graph, "f", 2)).toBeNull();
    expect(curveAt({ ...graph, objects: [{ kind: "kurve", id: "g", giac: "abs(x-1)", label: "g" }] }, "g", 1)?.slope).toBeNull();
    expect(holeNear(graph, "f", 2.01)?.id).toBe("H");
    expect(holeNear(graph, "f", 2.2)).toBeNull();
    expect([approx(1.157), approx(-0.001), approx(0.0123), approx(4)]).toEqual(["1,16", "-0,001", "0,012", "4"]);
  });
});
