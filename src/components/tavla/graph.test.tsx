// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GraphField } from "@/components/canvas";
import { BoardGraph } from "./BoardGraph";

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
});
afterEach(cleanup);

const limit: GraphField = {
  kind: "graf",
  id: "g",
  column: "venstre",
  x: [0, 4],
  y: [0, 6],
  parameters: [],
  objects: [
    { kind: "kurve", id: "f", giac: "(x^2-4)/(x-2)", label: "f(x)" },
    { kind: "hull", id: "H", curve: "f", x: 2, y: 4 },
    { kind: "punkt", id: "P", x: 1.99, y: 3.99, on: "f" },
  ],
};

describe("the graph on the board v2", () => {
  it("names the axes", () => {
    const { container } = render(<BoardGraph field={limit} />);
    expect([...container.querySelectorAll(".tavla-aksenavn")].map((t) => t.textContent)).toEqual(["x", "y"]);
  });

  it("names a hole as a point is named (what pointing calls «hullet H»), on the other side of a point beside it", () => {
    const { container } = render(<BoardGraph field={limit} />);
    const name = (id: string) => container.querySelector(`[data-obj="g.${id}"] text`);
    expect(name("H")?.textContent).toBe("H");
    expect(name("P")?.textContent).toBe("P");
    expect(name("H")?.getAttribute("text-anchor")).not.toBe(name("P")?.getAttribute("text-anchor"));
  });
});
