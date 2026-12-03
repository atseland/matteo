// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphDescription } from "@/components/chat/GraphViews";
import { renderMath } from "@/lib/math/katex";
import type { Figure } from "@/lib/ui-types";
import { InlineMath } from "./Math";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** jsdom lays nothing out: the widths are given, and the observer is run by hand. */
function layOut(content: number, room: number) {
  let resized = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  const { container } = render(<InlineMath latex="f(x) = x^{10} + x^{9} + x^{8}" />);
  const scroller = container.querySelector<HTMLElement>(".formel-scroll")!;
  Object.defineProperties(scroller, { scrollWidth: { value: content }, clientWidth: { value: room } });
  act(() => resized());
  return { container, scroller };
}

describe("a formula in a legend or a sentence", () => {
  it("scrolls when it is wider than its place: a keyboard stop with a shadow at the edge", () => {
    const { container, scroller } = layOut(600, 300);
    expect(screen.getByRole("group", { name: "Bred formel, rull sidelengs" })).toBe(scroller);
    expect(scroller.tabIndex).toBe(0);
    const wrap = container.querySelector(".formel-scroll-wrap")!;
    expect(wrap.hasAttribute("data-more-right")).toBe(true);
    expect(wrap.hasAttribute("data-more-left")).toBe(false);
    expect(container.querySelector(".matte .katex")).not.toBeNull();
  });

  it("is no keyboard stop when it fits", () => {
    const { scroller } = layOut(200, 300);
    expect(scroller.hasAttribute("tabindex")).toBe(false);
    expect(screen.queryByRole("group")).toBeNull();
  });
});

describe("a graph's description", () => {
  const figure: Figure = {
    kind: "figure",
    id: "g1",
    x: [0, 1],
    y: [0, 1],
    curves: [
      { label: "f", expression: "x^2", segments: [] },
      { label: "g", expression: "x^2x", segments: [] },
    ],
    points: [],
    lines: [],
  };

  it("typesets the equations it can, and keeps one it can't as its raw source in monospace", () => {
    const { container } = render(<GraphDescription figure={figure} />);
    const intro = container.querySelector("p")!;
    expect(intro.querySelectorAll(".katex")).toHaveLength(1);
    const raw = intro.querySelector("code")!;
    expect(raw.textContent).toBe("x^2x");
    expect(raw.className).toContain("font-mono");
  });
});

describe("the room around a fraction in running text", () => {
  it("is set on a class KaTeX really gives its unbreakable groups", () => {
    const css = readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const rule = /\.katex:not\(\.katex-display \.katex\) (\.[\w-]+):has\((\.[\w-]+)\)/.exec(css);
    expect(rule).not.toBeNull();
    const { body } = new DOMParser().parseFromString(renderMath("\\frac{1}{2}"), "text/html");
    expect(body.querySelector(`.katex ${rule![1]}:has(${rule![2]})`)).not.toBeNull();
  });
});
