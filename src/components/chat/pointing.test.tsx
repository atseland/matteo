// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveDisplaySettings } from "@/lib/client/display";
import { DEFAULT_DISPLAY } from "@/lib/display";
import type { Figure, Pointer } from "@/lib/ui-types";
import { Graph } from "./Graph";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { AnswerIdContext, highlightOnPage, PointedContext, PointingContext } from "./pointing";
import { PointerChip } from "./PointerChip";

const figure: Figure = {
  kind: "figure",
  id: "g1",
  x: [-2, 5],
  y: [0, 7],
  curves: [{ label: "f", expression: "(x^2-4)/(x-2)", segments: [[[-2, 0], [1, 3], [1.9, 3.9]], [[2.1, 4.1], [5, 7]]] }],
  points: [
    { label: "A", x: 1, y: 3 },
    { label: "hull", x: 2, y: 4, open: true },
  ],
  lines: [],
  table: { x: [1, 1.9, 2, 2.1], values: [[3, 3.9, null, 4.1]] },
};

afterEach(() => {
  cleanup();
  saveDisplaySettings(DEFAULT_DISPLAY);
});

/** The graph in a conversation: pointing sets the pointer, as the chat page does. */
function InChat({ onPoint, children }: { onPoint?: (p: Pointer | null) => void; children?: React.ReactNode }) {
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const set = (p: Pointer | null) => {
    setPointer(p);
    onPoint?.(p);
  };
  return (
    <PointingContext.Provider value={set}>
      <PointedContext.Provider value={{ pointer, clear: () => set(null) }}>
        {children ?? <Graph figure={figure} />}
        {pointer && <PointerChip pointer={pointer} onClear={() => set(null)} />}
      </PointedContext.Provider>
    </PointingContext.Provider>
  );
}

describe("pointing at a graph in an answer", () => {
  it("never writes a hole's height to the student, whatever the tutor named it", () => {
    const named: Figure = { ...figure, points: [{ label: "L (2, 4)", x: 2, y: 4, open: true }] };
    const { container } = render(<InChat>{<Graph figure={named} />}</InChat>);
    fireEvent.click(screen.getByRole("button", { name: "Hull ved x = 2" }));
    expect(container.querySelector('[data-punkt="g1:L (2, 4)"] > text')!.textContent).toBe("hull ved x = 2");
    expect(screen.getByText("Peker på").parentElement!.textContent).toContain("hull ved x = 2 på grafen");
    expect(container.textContent).not.toContain("(2, 4)");
  });

  it("rings the points, and asks from a small window by the tapped one", () => {
    const point = vi.fn();
    const { container } = render(<InChat onPoint={point} />);
    expect(container.querySelectorAll('[data-ring="svak"]')).toHaveLength(2);
    expect(screen.getByText(/Punkter med ring rundt/)).toBeTruthy();
    fireEvent.click(container.querySelector('[data-punkt="g1:hull"]')!);
    const window_ = screen.getByRole("dialog", { name: "Valgt sted på grafen" });
    expect(window_.textContent).toContain("Hull ved x = 2");
    expect(window_.textContent).toContain("ikke definert her");
    expect(point).not.toHaveBeenCalled();
    fireEvent.click(within(window_).getByRole("button", { name: "Spør om hullet" }));
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "hull", x: 2, y: 4, point: 1, open: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelectorAll('[data-ring="valgt"]')).toHaveLength(1);
    expect(screen.getByText("Peker på").parentElement!.textContent).toContain("hull ved x = 2 på grafen");
  });

  it("closes the window with Escape", () => {
    const { container } = render(<InChat />);
    fireEvent.click(container.querySelector('[data-punkt="g1:A"]')!);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the points and curves as buttons that point and let go", () => {
    const point = vi.fn();
    const { container } = render(<InChat onPoint={point} />);
    const hole = screen.getByRole("button", { name: "Hull ved x = 2" });
    expect(hole.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(hole);
    expect(hole.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(hole);
    expect(point).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Kurven f" }));
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "curve", figure: "g1", label: "f" });
    expect(container.querySelector("[data-valgt-kurve]")).not.toBeNull();
  });

  it("moves a sight along the curve with the arrow keys and asks about the spot with Enter", () => {
    const point = vi.fn();
    const { container } = render(<InChat onPoint={point} />);
    const svg = container.querySelector<SVGSVGElement>('svg[role="group"]')!;
    expect(svg.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(svg, { key: "Home" });
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(container.querySelector("[data-sikte]")).not.toBeNull();
    fireEvent.keyDown(svg, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Spør om dette stedet" }));
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "kurven f", x: 1, y: 3 });
  });

  const dense = (from: number, to: number) =>
    Array.from({ length: 241 }, (_, k) => from + (k * (to - from)) / 240)
      .filter((x) => Math.abs(x - 2) > 1e-9)
      .map((x) => [Number(x.toPrecision(4)), Number((x + 2).toPrecision(4))] as [number, number]);

  it("never says a height beside a hole from the sight, and Enter there asks about the hole", () => {
    const point = vi.fn();
    // The middle sample, where the sight starts, is the one right after the hole.
    const samples = dense(0, 4);
    const holed: Figure = {
      ...figure,
      x: [0, 4],
      curves: [{ label: "f", expression: "x+2", segments: [samples.slice(0, 120), samples.slice(120)] }],
      points: [{ label: "hull", x: 2, y: 4, open: true, on: "f" }],
    };
    const { container } = render(<InChat onPoint={point}>{<Graph figure={holed} />}</InChat>);
    const svg = container.querySelector<SVGSVGElement>('svg[role="group"]')!;
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(container.querySelector("p[aria-live]")!.textContent).toBe("Siktet står på kurven f, hull ved x = 2.");
    fireEvent.keyDown(svg, { key: "Enter" });
    expect(screen.getByRole("dialog").textContent).toContain("Hull ved x = 2");
    expect(screen.getByRole("dialog").textContent).not.toContain("y ≈");
    fireEvent.click(screen.getByRole("button", { name: "Spør om hullet" }));
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "point", figure: "g1", label: "hull", x: 2, y: 4, point: 0, open: true });
  });

  it("tells holes at the same x apart by their curve, and presses only the one pointed at", () => {
    const two: Figure = {
      ...figure,
      curves: [figure.curves[0], { label: "g", expression: "x", segments: [] }],
      points: [
        { label: "hull", x: 2, y: 4, open: true, on: "f" },
        { label: "hull", x: 2, y: 2, open: true, on: "g" },
      ],
    };
    const point = vi.fn();
    render(<InChat onPoint={point}>{<Graph figure={two} />}</InChat>);
    const first = screen.getByRole("button", { name: "Hull på kurven f ved x = 2" });
    const second = screen.getByRole("button", { name: "Hull på kurven g ved x = 2" });
    fireEvent.click(second);
    expect(point).toHaveBeenLastCalledWith(expect.objectContaining({ y: 2, point: 1, curve: "g" }));
    expect([first, second].map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    expect(screen.getByText("Peker på").parentElement!.textContent).toContain("hull på kurven g ved x = 2");
  });

  it("offers nothing to point at where nothing can be asked", () => {
    const { container } = render(<Graph figure={figure} />);
    expect(container.querySelector("[data-ring]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });
});

describe("the graph's tabs", () => {
  const selected = () => screen.getByRole("tab", { selected: true }).textContent;

  it("move with the arrow keys, one of them in the tab order, and show the table and the words", () => {
    render(<Graph figure={figure} />);
    expect(selected()).toBe("Graf");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Graf" }), { key: "ArrowRight" });
    expect(selected()).toBe("Tabell");
    expect(document.activeElement?.textContent).toBe("Tabell");
    expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(screen.getByRole("table").textContent).toContain("ikke definert (hull)");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(screen.getByRole("tab", { selected: true }).id);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Tabell" }), { key: "End" });
    expect(screen.getByRole("tabpanel").textContent).toContain("Hull ved x = 2");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Beskrivelse" }), { key: "ArrowRight" });
    expect(selected()).toBe("Graf");
  });

  it("open on the table when the student has chosen that", () => {
    saveDisplaySettings({ ...DEFAULT_DISPLAY, graphsAsTable: true });
    render(<Graph figure={figure} />);
    expect(selected()).toBe("Tabell");
  });

  it("moves focus to the chosen tab when the tutor's pointing hides the table being read", () => {
    saveDisplaySettings({ ...DEFAULT_DISPLAY, graphsAsTable: true });
    render(<Graph figure={figure} />);
    Element.prototype.scrollIntoView ??= () => {};
    window.matchMedia ??= () => ({ matches: false }) as MediaQueryList;
    screen.getByRole("tabpanel").focus();
    act(() => highlightOnPage({ target: "figure", figure: "g1" }));
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Graf" }));
    // Focus elsewhere stays where it is.
    fireEvent.click(screen.getByRole("tab", { name: "Beskrivelse" }));
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => highlightOnPage({ target: "figure", figure: "g1" }));
    expect(selected()).toBe("Graf");
    expect(document.activeElement).toBe(document.body);
  });

  it("turn back to the drawing when the tutor points into it, with the marker", () => {
    saveDisplaySettings({ ...DEFAULT_DISPLAY, graphsAsTable: true });
    const { container } = render(<Graph figure={figure} />);
    Element.prototype.scrollIntoView ??= () => {};
    window.matchMedia ??= () => ({ matches: false }) as MediaQueryList;
    act(() => highlightOnPage({ target: "figure", figure: "g1", point: "hull" }));
    expect(selected()).toBe("Graf");
    expect(container.querySelector('[data-punkt="g1:hull"]')!.classList.contains("se-her")).toBe(true);
  });
});

describe("a pointer at a graph in a stored answer", () => {
  it("says which answer the graph is in, and is not marked on a graph with the same id elsewhere", () => {
    const point = vi.fn();
    render(
      <InChat onPoint={point}>
        <AnswerIdContext.Provider value="answer-1">
          <Graph figure={figure} />
        </AnswerIdContext.Provider>
        <AnswerIdContext.Provider value="answer-2">
          <Graph figure={figure} />
        </AnswerIdContext.Provider>
      </InChat>
    );
    const [first, second] = screen.getAllByRole("button", { name: "Kurven f" });
    fireEvent.click(first);
    expect(point).toHaveBeenLastCalledWith({ kind: "pointer", target: "curve", figure: "g1", label: "f", message: "answer-1" });
    expect(first.getAttribute("aria-pressed")).toBe("true");
    expect(second.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("pointing at a formula", () => {
  it("marks the formula the student points at", () => {
    const { container } = render(
      <InChat>
        <MarkdownRenderer content={"$$f'(x) = 2x$$"} pointable />
      </InChat>
    );
    const formula = container.querySelector<HTMLElement>(".formel-display")!;
    expect(formula.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(formula);
    expect(formula.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(formula);
    expect(formula.getAttribute("aria-pressed")).toBe("false");
  });
});
