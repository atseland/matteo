// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer";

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
});
