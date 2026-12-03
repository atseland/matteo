// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within as inside } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardViewSchema, type BoardView } from "@/lib/board/content";
import { boardHtml } from "./BoardTex";
import { Canvas } from "./Canvas";
import { EXAMPLES } from "./examples";
import { elementFor, inkRect } from "./measure";

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!;
const region = (name: string) => inside(screen.getByRole("region", { name }));

/** Frames run when a test says so; jsdom has no layout, so elements get the boxes the test gives them. */
let frames: FrameRequestCallback[] = [];
let observers: ResizeObserverCallback[] = [];
let width = 390;

beforeEach(() => {
  frames = [];
  observers = [];
  width = 390;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames[id - 1] = () => {};
  });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => 600);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Gives every element a box of its own, in document order down the board. */
function layout() {
  const boxes = new Map<Element, DOMRect>();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("lerret")) return new DOMRect(0, 0, width, 600);
    if (this.classList.contains("formel-scroll")) return new DOMRect(0, 0, 0, 0);
    let box = boxes.get(this);
    if (!box) boxes.set(this, (box = new DOMRect(20 + (boxes.size % 5) * 30, 20 + boxes.size * 4, 40, 20)));
    return box;
  });
}

/** The screen changes width: every observer hears of it, and the board is painted again. */
function resize(to: number) {
  width = to;
  act(() => observers.forEach((callback) => callback([], {} as ResizeObserver)));
  paint();
}

/** Runs frames until nothing more asks for one. */
function paint() {
  for (let round = 0; round < 6 && frames.length; round++) {
    const due = frames;
    frames = [];
    act(() => due.forEach((f) => f(0)));
  }
}

const marksIn = (container: HTMLElement) => [...container.querySelectorAll(".lerret-merker [data-mark]")].map((el) => el.getAttribute("data-mark"));

describe("the example boards", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s is a board code could have built, with every target on it", (_, e) => {
    expect(boardViewSchema.safeParse(JSON.parse(JSON.stringify(e.view))).error).toBeUndefined();
    const { container } = render(<Canvas view={e.view} onGapSubmit={() => {}} />);
    const root = container.querySelector<HTMLElement>(".lerret")!;
    const targets = e.view.marks.flatMap((m) => (m.kind === "pil" ? [m.from, m.to] : [m.target]));
    if (e.highlight) targets.push(e.highlight.target);
    for (const path of targets) expect(elementFor(root, path), path).not.toBeNull();
    // Nothing on the board is drawn as an error.
    expect(container.querySelector(".katex-error")).toBeNull();
  });
});

describe("the canvas", () => {
  it("keeps the fields in the order they arrived, and stacks them in two columns on a wide board", () => {
    layout();
    const { container } = render(<Canvas view={example("e3").view} />);
    paint();
    const order = () => [...container.querySelectorAll("[data-obj]")].map((el) => el.getAttribute("data-obj"));
    expect(order()).toEqual(["g", "t", "r"]);
    expect(container.querySelector(".lerret-kolonner")).toBeNull();
    resize(1000);
    expect(order()).toEqual(["g", "t", "r"]);
    const places = [...container.querySelectorAll<HTMLElement>(".lerret-kolonner > .lerret-plass")];
    expect(places.map((p) => p.dataset.column)).toEqual(["høyre", "venstre", "venstre"]);
    // The graph and the table each start their column; the working stands under the table.
    expect(places.map((p) => p.style.gridRow)).toEqual(["1 / span 20", "1 / span 52", "53 / span 20"]);
  });

  it("keeps the gap's focus, its text and its element when the columns change", () => {
    layout();
    render(<Canvas view={example("e1").view} onGapSubmit={() => {}} />);
    paint();
    const input = screen.getByRole("textbox");
    input.focus();
    fireEvent.change(input, { target: { value: "x^2" } });
    for (const to of [1000, 390]) {
      resize(to);
      expect(screen.getByRole("textbox")).toBe(input);
      expect(input).toHaveFocus();
      expect(input).toHaveValue("x^2");
    }
  });

  it("hides the marks from a change until the board is measured again, and keeps them drawn", () => {
    layout();
    width = 1000;
    const view = example("e1").view;
    const { container, rerender } = render(<Canvas view={view} />);
    paint();
    const layers = () => [...container.querySelectorAll(".lerret-merker")].map((l) => l.hasAttribute("data-stale"));
    const ring = container.querySelector('[data-mark="ring"]');
    expect(layers()).toEqual([false, false]);
    rerender(<Canvas view={{ ...view, fields: [...view.fields].reverse() }} />);
    expect(layers()).toEqual([true, true]);
    expect(container.querySelector('[data-mark="ring"]')).toBe(ring);
    paint();
    expect(layers()).toEqual([false, false]);
    // An equal board passed anew is the same board.
    rerender(<Canvas view={structuredClone({ ...view, fields: [...view.fields].reverse() })} highlights={[]} />);
    expect(layers()).toEqual([false, false]);
  });

  it("survives ids that are also names every object has", () => {
    layout();
    const e1 = example("e1").view;
    for (const id of ["constructor", "toString", "hasOwnProperty"]) {
      const view: BoardView = {
        ...e1,
        fields: e1.fields.map((f) => (f.kind === "elevarbeid" ? { ...f, lines: f.lines.map((l) => (l.gap ? { ...l, gap: id } : l)) } : f)),
        marks: [...e1.marks, { kind: "ring", id: "x", target: "constructor", byCode: false }],
      };
      const send = vi.fn();
      render(<Canvas view={view} onGapSubmit={send} />);
      paint();
      expect(screen.getByRole("textbox")).toHaveValue("");
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
      fireEvent.click(screen.getByRole("button", { name: "Svar" }));
      expect(send).toHaveBeenCalledWith(id, "x");
      expect(document.body.innerHTML).not.toContain("NaN");
      cleanup();
    }
  });

  it("says each glow when it starts", () => {
    const e1 = example("e1");
    const { rerender } = render(<Canvas view={e1.view} />);
    const status = region("Tavla").getAllByRole("status").at(-1)!;
    expect(status).toBeEmptyDOMElement();
    expect(status).toHaveAttribute("aria-atomic", "false");
    rerender(<Canvas view={e1.view} highlights={[e1.highlight!]} />);
    expect(status).toHaveTextContent(/^Uthevet nå: «.+» i linje 1 i utregningen\.$/);
    cleanup();
    const e5 = example("e5");
    render(<Canvas view={e5.view} highlights={[e5.highlight!]} />);
    expect(screen.getByText("Uthevet nå: ordet «eksakt» i oppgaven.")).toBeInTheDocument();
  });

  it("makes a wide table or sign chart a keyboard stop with a name, only while there is more to scroll to", () => {
    let content = 600;
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => content);
    render(<Canvas view={example("e7").view} />);
    paint();
    expect(screen.getByRole("group", { name: "Bred fortegnslinje, rull sidelengs" })).toHaveAttribute("tabindex", "0");
    content = 200;
    resize(390);
    expect(screen.queryByRole("group", { name: "Bred fortegnslinje, rull sidelengs" })).toBeNull();
    cleanup();
    content = 600;
    render(<Canvas view={example("e3").view} />);
    paint();
    expect(screen.getByRole("group", { name: "Bred tabell, rull sidelengs" })).toHaveAttribute("tabindex", "0");
  });

  it("makes an equation too wide for its two sides one scroller of its own", () => {
    let left = 40;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("katex-base")) return new DOMRect(0, 0, this.closest(".lerret-venstre") ? left : 120, 20);
      // The ✓'s cell is the whole row once the line scrolls (canvas.css): the answer must not hang on it.
      if (this.classList.contains("lerret-sjekk")) return new DOMRect(0, 0, this.closest("[data-overwide]") ? 300 : 28, 20);
      return new DOMRect(0, 0, this.hasAttribute("data-line") ? 300 : 40, 20);
    });
    const { container } = render(<Canvas view={example("e1").view} />);
    paint();
    expect(screen.queryByRole("group", { name: "Bred likning, rull sidelengs" })).toBeNull();
    left = 260;
    resize(390);
    const wideLines = screen.getAllByRole("group", { name: "Bred likning, rull sidelengs" });
    // Every line with a left side; both sides are inside the one scroller.
    expect(wideLines).toHaveLength(4);
    expect(wideLines[0]).toHaveAttribute("tabindex", "0");
    expect(wideLines[0].querySelectorAll(".lerret-formel")).toHaveLength(2);
    expect(container.querySelector('[data-t="e.1"]')).toHaveAttribute("data-overwide");
    // It settles: nothing more is asked of the screen, and the marks are shown.
    expect(frames).toEqual([]);
    expect(container.querySelector(".lerret-merker[data-stale]")).toBeNull();
  });

  it("draws the marks after measuring, as arrows between columns and as pairs of numbers on one", () => {
    layout();
    width = 1000;
    const { container } = render(<Canvas view={example("e1").view} />);
    expect(marksIn(container)).toEqual([]);
    paint();
    expect(marksIn(container)).toContain("ring");
    expect(marksIn(container)).toContain("pil");
    expect(marksIn(container)).not.toContain("pil-nummer");
    cleanup();
    width = 390;
    const narrow = render(<Canvas view={example("e1").view} />);
    paint();
    const numbers = [...narrow.container.querySelectorAll('[data-mark="pil-nummer"] text')].map((t) => t.textContent);
    expect(numbers).toEqual(["1", "1"]);
    expect(marksIn(narrow.container)).not.toContain("pil");
  });

  it("glows only while a highlight is passed, and lights a quoted word in the task", () => {
    layout();
    const e1 = example("e1");
    const { container, rerender } = render(<Canvas view={e1.view} highlights={[e1.highlight!]} />);
    paint();
    expect(marksIn(container)).toContain("uthev");
    rerender(<Canvas view={e1.view} />);
    paint();
    expect(marksIn(container)).not.toContain("uthev");
    cleanup();
    const e5 = example("e5");
    const task = render(<Canvas view={e5.view} highlights={[e5.highlight!]} />);
    expect(task.container.querySelector("mark.lerret-ord")).toHaveTextContent("eksakt");
  });

  it("says the marks in words, and the code's ring that a line doesn't hold", () => {
    render(<Canvas view={example("e1").view} />);
    const sheet = screen.getByRole("region", { name: "Fra arket ditt" });
    expect(sheet).toHaveTextContent("Linje 2 i arbeidet ditt er ringet inn: den holder ikke.");
    expect(sheet).toHaveTextContent(/Pil 1 fra «.+» i linje 2 i arbeidet ditt til «.+» i linje 1 i utregningen\./);
  });

  it("puts ✓ only on steps the CAS confirmed, with the exception by it", () => {
    render(<Canvas view={example("e1").view} />);
    expect(screen.queryByText("Sjekket med CAS: stemmer")).toBeNull();
    cleanup();
    const limit = render(<Canvas view={example("e3").view} />);
    const lines = [...limit.container.querySelectorAll("[data-line]")];
    expect(lines.map((l) => l.querySelector(".lerret-hake") !== null)).toEqual([false, true, true]);
    expect(lines[2].querySelector(".lerret-unntak annotation")).toHaveTextContent("x \\neq 2");
  });

  it("colours roles from data-r on the board's own spans, and names them under the board", () => {
    const { container } = render(<Canvas view={example("e1").view} />);
    expect(container.querySelector('[data-t="e.2.h.f1-2"], [data-t="e.2.h.f1"]')).not.toBeNull();
    expect(container.querySelector('.katex-html [data-r="1d"]')).not.toBeNull();
    const legend = screen.getByRole("list", { name: "Fargene på tavla" });
    expect(inside(legend).getAllByRole("listitem")).toHaveLength(4);
    expect(legend).toHaveTextContent("merket med strek under");
    // No colour is written into the formulas.
    expect(container.innerHTML).not.toContain("\\textcolor");
    const inline = [...container.querySelectorAll<HTMLElement>(".katex [style]")].map((el) => el.style.color).filter(Boolean);
    // Only KaTeX's own room-holders (\\hphantom in the gap).
    expect(inline.filter((c) => c !== "transparent")).toEqual([]);
  });

  it("stands a note fixed to a line under that line, not as a field of its own", () => {
    const { container } = render(<Canvas view={example("e7").view} />);
    expect(container.querySelector('[data-obj="n"]')).toBeNull();
    expect(container.querySelector('[data-t="r.3"] [data-note="n"]')).toHaveTextContent("Her kan faktorene leses rett av.");
  });

  it("draws the sign chart as a table that reads, and the number line in words", () => {
    render(<Canvas view={example("e7").view} />);
    const chart = region("Fortegnslinje").getByRole("table");
    expect(chart.querySelector('[data-t="fl.r4.i2"]')).toHaveTextContent("negativ");
    expect(chart.querySelector('[data-t="fl.r4.p2"]')).toHaveTextContent("null");
    expect(region("Tallinje").getByRole("list")).toHaveTextContent(/Intervall fra .*\(ikke med\) til .*\(ikke med\)\./);
  });

  it("holds a place for the graph, or draws it with the caller's player", () => {
    const view = example("e3").view;
    render(<Canvas view={view} />);
    expect(screen.getByText("Grafen kommer her.")).toBeInTheDocument();
    cleanup();
    render(<Canvas view={view} renderGraph={(g) => <p>Spiller for {g.id}</p>} />);
    expect(screen.getByText("Spiller for g")).toBeInTheDocument();
  });

  it("says when a transcription isn't confirmed", () => {
    const view: BoardView = { ...example("e1").view, fields: example("e1").view.fields.map((f) => (f.kind === "elevarbeid" ? { ...f, confirmed: false } : f)) };
    render(<Canvas view={view} />);
    expect(screen.getByText(/ikke bekreftet ennå/)).toBeInTheDocument();
  });
});

describe("the gap", () => {
  const field = () => screen.getByRole("textbox", { name: "Luka i linje 3: skriv det som mangler" });

  it("previews what is typed as typeset maths and sends it, without a fasit anywhere", () => {
    const send = vi.fn();
    const { container } = render(<Canvas view={example("e1").view} onGapSubmit={send} />);
    const answer = screen.getByRole("button", { name: "Svar" });
    expect(answer).toBeDisabled();
    fireEvent.change(field(), { target: { value: "x² · e^x" } });
    const preview = container.querySelector(".lerret-luke-lest")!;
    expect(preview).toHaveTextContent("Slik leses det:");
    expect(preview.querySelector("annotation")).toHaveTextContent("x^{2} e^{x}");
    fireEvent.click(answer);
    expect(send).toHaveBeenCalledWith("l", "x^2 · e^x");
    expect(field()).toHaveAttribute("autocomplete", "off");
  });

  it("is calm about what it can't read yet, and keeps what was typed when the board changes", () => {
    const send = vi.fn();
    const view = example("e1").view;
    const { container, rerender } = render(<Canvas view={view} onGapSubmit={send} />);
    fireEvent.change(field(), { target: { value: "x^2*(" } });
    expect(container.querySelector(".lerret-luke-lest")).toHaveTextContent("Jeg klarer ikke å lese det ennå.");
    expect(container.querySelector(".katex-error, [role=alert]")).toBeNull();
    rerender(<Canvas view={{ ...view, marks: [] }} onGapSubmit={send} />);
    expect(field()).toHaveValue("x^2*(");
  });

  it("starts empty in a new gap with the same id (a new task): what was typed belongs to the gap it was typed in", () => {
    const view = example("e1").view;
    const { rerender } = render(<Canvas view={view} onGapSubmit={vi.fn()} />);
    fireEvent.change(field(), { target: { value: "x^2*e^x" } });
    const renewed: BoardView = {
      ...view,
      fields: view.fields.map((f) => (f.kind === "elevarbeid" ? { ...f, lines: f.lines.map((l) => (l.gap ? { ...l, gapKey: "ny-luke" } : l)) } : f)),
    };
    rerender(<Canvas view={renewed} onGapSubmit={vi.fn()} />);
    expect(field()).toHaveValue("");
  });

  it("waits while an answer is on its way", () => {
    const send = vi.fn();
    render(<Canvas view={example("e1").view} onGapSubmit={send} gapBusy />);
    fireEvent.change(field(), { target: { value: "x" } });
    fireEvent.submit(field().closest("form")!);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows the last answer that didn't hold beside the gap, and keeps the gap open to answer again", () => {
    const view = example("e1").view;
    const tried = {
      ...view,
      fields: view.fields.map((f) =>
        f.kind === "elevarbeid" ? { ...f, lines: f.lines.map((l) => (l.gap ? { ...l, attempt: { latex: "x^{2}", check: "feil" as const } } : l)) } : f
      ),
    };
    const { container } = render(<Canvas view={tried} onGapSubmit={() => {}} />);
    expect(container.querySelector(".lerret-forsok")).toHaveTextContent("Svaret ditt:");
    expect(container.querySelector(".lerret-forsok")).toHaveTextContent("holder ikke");
    expect(field()).toBeEnabled();
  });

  it("is only a box on a board that can't be answered", () => {
    const { container } = render(<Canvas view={example("e1").view} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(container.querySelector('.katex-html [data-r="luke"]')).not.toBeNull();
  });

  it("lies over the room in the formula once it is measured", () => {
    layout();
    const { container } = render(<Canvas view={example("e1").view} onGapSubmit={() => {}} />);
    expect(field()).not.toHaveAttribute("data-placed");
    paint();
    expect(field()).toHaveAttribute("data-placed");
    expect(container.querySelector('[data-t="e.3"]')).toHaveAttribute("data-placed");
  });
});

describe("what scrolls out of sight", () => {
  /** A box at `x` inside a scroller that shows 0–100. */
  const board = (html: string, x: number) => {
    document.body.innerHTML = html;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.hasAttribute("data-view") ? new DOMRect(0, 0, 100, 40) : new DOMRect(x, 0, 40, 20);
    });
    return inkRect(document.querySelector("[data-t]")!, { left: 0, top: 0 });
  };
  const formula = '<span class="formel-scroll" data-view><span class="katex-html"><span data-t="r.1.h"><span class="frac-line"></span></span></span></span>';
  const cell = '<div class="lerret-rull" data-view><table><tbody><tr><td data-t="t.r1.c1">0</td></tr></tbody></table></div>';
  const equation = '<ol><li class="lerret-linje" data-overwide><span class="lerret-likning" data-view><span class="katex-html"><span data-t="r.1.v"><span class="frac-line"></span></span></span></span></li></ol>';

  it.each([["a formula", formula], ["a table", cell], ["a wide equation", equation]])("gives no box to a mark in %s, and clips one half in view", (_, html) => {
    expect(board(html, 150)).toBeNull();
    expect(board(html, 80)).toMatchObject({ x: 80, w: 20 });
    expect(board(html, 10)).toMatchObject({ x: 10, w: 40 });
    document.body.innerHTML = "";
  });
});

describe("the tutor's maths on the board", () => {
  it("keeps to the board's notation: no colour or HTML, and never the raw source", () => {
    for (const latex of ["\\textcolor{red}{x}", "\\color{red} x", "\\htmlData{t=a.1}{x}", "\\frac{1}{", "\\notacommand x"]) {
      const html = boardHtml(latex, false, "tutor");
      expect(html, latex).toContain("formelen kan ikke vises");
      expect(html, latex).not.toMatch(/red|textcolor|notacommand|frac|katex-error/);
    }
    expect(boardHtml("x \\in \\mathbb{R}, \\ln e = 1", false, "tutor")).toContain("katex");
    expect(boardHtml("x^{2} \\neq 2{,}5", false, "tutor")).toContain("katex-html");
  });

  it("applies in a sentence on the board", () => {
    const view: BoardView = { fields: [{ kind: "notat", id: "n", column: "venstre", text: "Se på $\\textcolor{red}{x^2}$ her." }], marks: [], legend: [] };
    const { container } = render(<Canvas view={view} />);
    expect(container).toHaveTextContent("Se på (formelen kan ikke vises) her.");
    expect(container.innerHTML).not.toContain("red");
  });

  it("says «med unntak» rather than show a value it can't typeset", () => {
    const e3 = example("e3").view;
    const view: BoardView = { ...e3, fields: e3.fields.map((f) => (f.kind === "utregning" ? { ...f, lines: f.lines.map((l) => (l.domain ? { ...l, domain: { variable: "x", excluded: ["rootof([[1,0],[1,0,-2]])$"] } } : l)) } : f)) };
    const { container } = render(<Canvas view={view} />);
    expect(container.querySelector(".lerret-unntak")).toHaveTextContent("med unntak");
    expect(container).not.toHaveTextContent("rootof");
  });
});

describe("a graph object's element", () => {
  it("is found by its path, capitals and all (g.A), and a path that is none finds nothing", () => {
    const root = document.createElement("div");
    root.innerHTML = '<section data-obj="g" data-graph=""><svg><circle data-obj="g.A"></circle></svg></section>';
    expect(elementFor(root, "g.A")?.getAttribute("data-obj")).toBe("g.A");
    // Not drawn on its own: the graph.
    expect(elementFor(root, "g.B2")?.getAttribute("data-obj")).toBe("g");
    expect(elementFor(root, 'g"] *')).toBeNull();
  });
});
