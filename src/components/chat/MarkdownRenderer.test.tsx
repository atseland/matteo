// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Figure, Pointer } from "@/lib/ui-types";
import { MarkdownRenderer, splitMarkers } from "./MarkdownRenderer";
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
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "bunnpunkt", x: 0, y: 0 });
  });
});
