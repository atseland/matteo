// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within as inside } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardViewSchema, type BoardView } from "@/lib/board/content";
import { Canvas } from "./Canvas";
import { EXAMPLES } from "./examples";
import { elementFor } from "./measure";

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!;
const region = (name: string) => inside(screen.getByRole("region", { name }));

/** Frames run when a test says so; jsdom has no layout, so elements get the boxes the test gives them. */
let frames: FrameRequestCallback[] = [];
let width = 390;

beforeEach(() => {
  frames = [];
  width = 390;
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
  it("places the fields in the order they arrived on a narrow board, and in two columns on a wide one", () => {
    const view = example("e3").view;
    const { container } = render(<Canvas view={view} />);
    paint();
    const order = () => [...container.querySelectorAll("[data-obj]")].map((el) => el.getAttribute("data-obj"));
    expect(order()).toEqual(["g", "t", "r"]);
    expect(container.querySelector(".lerret-kolonner")).toBeNull();
    cleanup();
    width = 1000;
    const wide = render(<Canvas view={view} />);
    paint();
    const columns = [...wide.container.querySelectorAll(".lerret-kolonne")].map((c) => [...c.querySelectorAll("[data-obj]")].map((el) => el.getAttribute("data-obj")));
    expect(columns).toEqual([["t", "r"], ["g"]]);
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

  it("waits while an answer is on its way", () => {
    const send = vi.fn();
    render(<Canvas view={example("e1").view} onGapSubmit={send} gapBusy />);
    fireEvent.change(field(), { target: { value: "x" } });
    fireEvent.submit(field().closest("form")!);
    expect(send).not.toHaveBeenCalled();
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
