// @vitest-environment jsdom
import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Figure, Pointer, Video } from "@/lib/ui-types";
import { Graph, pointLabel } from "./Graph";
import { joinLines, MarkdownRenderer, normalizeLatex, splitMarkers, stackLines } from "./MarkdownRenderer";
import { PointingContext } from "./pointing";

const figure: Figure = {
  kind: "figure",
  id: "g1",
  x: [-2, 2],
  y: [-3, 3],
  curves: [{ label: "f", expression: "x^2", segments: [[[-1, 1], [0, 0], [1, 1]]] }],
  points: [{ label: "bunnpunkt", x: 0, y: 0 }],
  lines: [],
};

describe("MarkdownRenderer", () => {
  it("renders inline and display LaTeX with KaTeX", () => {
    const { container } = render(
      <MarkdownRenderer content={"Kjerneregelen: $h'(x) = f'(g(x))g'(x)$\n\n$$\\int_0^1 x\\,dx$$"} />
    );
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("converts \\( \\) and \\[ \\] delimiters before markdown parsing", () => {
    const { container } = render(<MarkdownRenderer content={"Svar: \\(x^2\\) og \\[y = 2\\]"} />);
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
  });

  it("does not render raw HTML from model output", () => {
    const { container } = render(<MarkdownRenderer content={"<img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("img")).toBeNull();
  });

  it("loads images only from this app's own image route", () => {
    const id = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
    const own = render(<MarkdownRenderer content={`![bilde](/api/images/${id})`} />);
    expect(own.container.querySelector("img")?.getAttribute("src")).toBe(`/api/images/${id}`);
    for (const src of [
      "https://evil.example/p.png",
      "//evil.example/p.png",
      "/api/images/../../x",
      "/other.png",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
    ]) {
      const { container } = render(<MarkdownRenderer content={`![skjult](${src})`} />);
      expect(container.querySelector("img")).toBeNull();
      expect(container.textContent).toContain("[bilde: skjult]");
    }
  });

  it("frames videos only from allowed hosts", () => {
    const video = (url: string): Video => ({ kind: "video", id: "v1", title: "T", url, page: "P" });
    const ok = render(
      <MarkdownRenderer content="[[video:v1]]" videos={new Map([["v1", video("https://players.brightcove.net/1/x/index.html?videoId=2")]])} />
    );
    expect(ok.container.querySelector("iframe")?.getAttribute("src")).toContain("players.brightcove.net");
    for (const url of ["http://players.brightcove.net/x", "https://evil.example/x", "javascript:alert(1)", "https://players.brightcove.net.evil.example/x"]) {
      const { container } = render(<MarkdownRenderer content="[[video:v1]]" videos={new Map([["v1", video(url)]])} />);
      expect(container.querySelector("iframe")).toBeNull();
    }
  });

  it("shows a figure once and drops double-bracket tokens the model made up", () => {
    expect(splitMarkers("[[figur:g1]] Se grafen [[g1]] igjen: [[figur:g1]]")).toEqual([
      { kind: "figur", id: "g1" },
      { text: " Se grafen  igjen: " },
    ]);
  });

  it("places graphs where their markers are, and leaves unknown markers out", () => {
    expect(splitMarkers("Se her:\n\n[[figur:g1]]\n\nog [[video:v1]]")).toEqual([
      { text: "Se her:\n\n" },
      { kind: "figur", id: "g1" },
      { text: "\n\nog " },
      { kind: "video", id: "v1" },
    ]);
    const { container } = render(
      <MarkdownRenderer content={"Grafen:\n\n[[figur:g1]]\n\n[[figur:g9]]"} figures={new Map([["g1", figure]])} />
    );
    expect(container.querySelectorAll("[data-figur]")).toHaveLength(1);
    expect(container.querySelector('[data-punkt="g1:bunnpunkt"]')).not.toBeNull();
  });

  it("tags display formulas, and lets the student point at one or at a point on a graph", () => {
    const point = vi.fn<(p: Pointer) => void>();
    const { container } = render(
      <PointingContext.Provider value={point}>
        <MarkdownRenderer content={"$$f'(x) = 2x$$\n\n[[figur:g1]]"} figures={new Map([["g1", figure]])} pointable />
      </PointingContext.Provider>
    );
    const formula = container.querySelector<HTMLElement>('[data-formel="f\'(x)=2x"]');
    expect(formula).not.toBeNull();
    fireEvent.click(formula!);
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "formula", latex: "f'(x) = 2x" });
    fireEvent.click(container.querySelector('[data-punkt="g1:bunnpunkt"]')!);
    fireEvent.click(within(container).getByRole("button", { name: "Spør om punktet" }));
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "bunnpunkt", x: 0, y: 0, point: 0 });
  });

  it("keeps the whole text when an answer with inline math streams in", () => {
    const final =
      "**Neste steg** er å derivere $f'(x)$ på samme måte for å finne $f''(x)$. Prøv det!\n\n$$\nf'(x) = 3x^2 - 12x + 9\n$$\n\nSå setter du $f''(x) = 0$.";
    const { container, rerender } = render(<MarkdownRenderer content="" pointable />);
    // Chunks as they arrive, cut anywhere: inside a formula, right after a $, inside a display formula.
    for (let end = 1; end <= final.length; end += 7) rerender(<MarkdownRenderer content={final.slice(0, end)} pointable />);
    rerender(<MarkdownRenderer content={final} pointable />);
    const text = container.textContent!;
    expect(text).toContain("på samme måte for å finne");
    expect(text).toContain("Prøv det!");
    expect(text).toContain("Så setter du");
    expect(text).not.toContain("$");
    expect(container.querySelectorAll(".formel-inline")).toHaveLength(3);
    expect(container.querySelectorAll(".formel-display")).toHaveLength(1);
    // The same DOM as rendering the finished answer at once (as after a reload).
    const fresh = render(<MarkdownRenderer content={final} pointable />).container;
    expect(container.innerHTML).toBe(fresh.innerHTML);
  });

  it("shows an unclosed $ or $$ as text while it streams", () => {
    const { container, rerender } = render(<MarkdownRenderer content={"Neste steg er å derivere $"} />);
    expect(container.textContent).toBe("Neste steg er å derivere $");
    rerender(<MarkdownRenderer content={"Da blir nevneren $x - 2"} />);
    expect(container.textContent).toBe("Da blir nevneren $x - 2");
    rerender(<MarkdownRenderer content={"Se her:\n\n$$\nf(x) = x^2"} />);
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.textContent).toContain("f(x) = x^2");
    expect(normalizeLatex("$$a$$ og $$b")).toBe("$$a$$ og \\$\\$b");
  });

  it("renders $$...$$ inside a line as a display formula", () => {
    const { container } = render(<MarkdownRenderer content={"Vi får $$f'(x) = 2x$$ og $g(x)$."} />);
    expect(container.querySelectorAll(".formel-display .katex-display")).toHaveLength(1);
    expect(container.querySelectorAll(".formel-inline")).toHaveLength(1);
  });

  it("stacks several equations in one display formula", () => {
    expect(stackLines("f(x) = x^2 \\\\ f'(x) = 2x")).toBe("\\begin{gathered}f(x) = x^2 \\\\ f'(x) = 2x\\end{gathered}");
    expect(stackLines("f(x) &= x^2 \\\\ f'(x) &= 2x \\\\")).toBe("\\begin{aligned}f(x) &= x^2 \\\\ f'(x) &= 2x \\end{aligned}");
    expect(stackLines("\\begin{cases} 1 \\\\ 2 \\end{cases}")).toBe("\\begin{cases} 1 \\\\ 2 \\end{cases}");
    expect(stackLines("\\frac{a}{b} \\, x")).toBe("\\frac{a}{b} \\, x");
    expect(stackLines("\\{1 \\\\ 2\\}")).toBe("\\begin{gathered}\\{1 \\\\ 2\\}\\end{gathered}");
    expect(joinLines("a = 1 \\\\ b = 2")).toBe("a = 1 \\qquad  b = 2");
    const { container } = render(<MarkdownRenderer content={"$$\nf(x) = x^3 \\\\ f'(x) = 3x^2\n$$"} />);
    // Stacked lines are rows of a KaTeX table; on one line there would be none.
    expect(container.querySelector(".katex-display .mtable")).not.toBeNull();
  });

  it("lets the student point at inline and display formulas by click or keyboard, each with its own name", () => {
    const point = vi.fn<(p: Pointer) => void>();
    const { container } = render(
      <PointingContext.Provider value={point}>
        <MarkdownRenderer content={"Når $x \\to 2$ går\n\n$$\\lim_{x \\to 2} f(x) = 4$$"} pointable />
      </PointingContext.Provider>
    );
    const inline = container.querySelector<HTMLElement>(".formel-inline")!;
    const display = container.querySelector<HTMLElement>(".formel-display")!;
    expect(inline.tabIndex).toBe(0);
    expect(display.tabIndex).toBe(0);
    expect(inline.getAttribute("aria-label")).not.toBe(display.getAttribute("aria-label"));
    fireEvent.click(inline);
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "formula", latex: "x \\to 2" });
    fireEvent.keyDown(display, { key: "Enter" });
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "formula", latex: "\\lim_{x \\to 2} f(x) = 4" });
    fireEvent.keyDown(inline, { key: " " });
    expect(point).toHaveBeenCalledTimes(3);
  });

  it("leaves a lone number or letter out of the tab order", () => {
    const { container } = render(
      <PointingContext.Provider value={vi.fn()}>
        <MarkdownRenderer content={"Når $x$ går mot $2$, går $f(x)$ mot $-4$."} pointable />
      </PointingContext.Provider>
    );
    expect([...container.querySelectorAll(".formel[role=button]")].map((b) => b.getAttribute("data-latex"))).toEqual(["f(x)"]);
  });

  it("makes nothing pointable outside the tutor's answers", () => {
    const { container } = render(<MarkdownRenderer content={"$x$ og $$y$$"} />);
    expect(container.querySelector("[role=button]")).toBeNull();
    expect(container.querySelector('[data-formel="y"]')).not.toBeNull();
  });
});

describe("Graph", () => {
  const withPoint = (label: string): Figure => ({ ...figure, points: [{ label, x: 0, y: 0 }] });

  it("names its axes and writes each point's coordinates once", () => {
    const { container } = render(<Graph figure={withPoint("(0, 0)")} />);
    const texts = [...container.querySelectorAll("text")].map((t) => t.textContent);
    expect(texts).toContain("x");
    expect(texts).toContain("y");
    expect(texts).toContain("(0, 0)");
    expect(texts.filter((t) => t === "0")).toHaveLength(1);
    expect(pointLabel("bunnpunkt", -1.5, 2)).toBe("bunnpunkt (−1,5, 2)");
    expect(pointLabel("A(1, 2)", 1, 2)).toBe("A(1, 2)");
  });

  it("lets the student reach a marked point with the keyboard, through the buttons under the graph", () => {
    const point = vi.fn<(p: Pointer) => void>();
    const { container } = render(
      <PointingContext.Provider value={point}>
        <Graph figure={withPoint("bunnpunkt")} />
      </PointingContext.Provider>
    );
    const target = container.querySelector<SVGGElement>('[data-punkt="g1:bunnpunkt"]')!;
    // One way for the keyboard: the button, not a second tab stop in the drawing.
    expect(target.getAttribute("tabindex")).toBeNull();
    // A target as big as a fingertip: 44 px across.
    expect(target.querySelector("circle")!.getAttribute("r")).toBe("22");
    const button = within(container).getByRole("button", { name: "Bunnpunkt (0, 0)" });
    fireEvent.click(button);
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "bunnpunkt", x: 0, y: 0, point: 0 });
  });
});
