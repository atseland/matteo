// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Graph } from "@/components/chat/Graph";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Board, Pointer } from "@/lib/ui-types";
import { ChatInput } from "@/components/chat/ChatInput";
import { BoardContext, ReturnedGapContext, type ReturnedGap } from "./BoardContext";
import { BoardLayout, boardsIn } from "./BoardLayout";
import { BoardView } from "./BoardView";
import { BoardList } from "./BoardList";
import { BoardMention } from "./BoardMention";
import { boardGraphLabel, notableLines } from "./labels";

afterEach(cleanup);

const board: Board = {
  kind: "board",
  id: "t-1",
  title: "Oppgave 3",
  lines: [
    { latex: "f(x) = x^2 e^x" },
    { latex: "(u v)' = u'v + uv'" },
    { latex: "u' = 2x", status: "riktig", check: "diff(x^2,x) = 2*x" },
    { latex: "f'(x) = 2x e^x + \\square", status: "din_tur" },
  ],
  marks: [{ line: 2, start: 15, end: 18, label: "Se her" }],
};

describe("the board", () => {
  it("finds the boards of a conversation, oldest first, a re-sent one replacing its copy", () => {
    const newer = { ...board, id: "t-2" };
    const messages = [
      { id: "a", role: "assistant", parts: [{ type: "data-board", id: "t-1", data: board }] },
      { id: "b", role: "assistant", parts: [{ type: "data-board", id: "t-2", data: newer }, { type: "data-board", id: "t-2", data: newer }] },
    ] as ChatUIMessage[];
    expect(boardsIn(messages).map((b) => b.id)).toEqual(["t-1", "t-2"]);
  });

  it("points the answer to the marked lines and the student's line", () => {
    expect(notableLines(board)).toEqual([2, 4]);
    expect(boardGraphLabel("kurven f", 3.5, 5.5)).toBe("kurven f ved x ≈ 3,5");
    expect(boardGraphLabel("punktet", 1.25, -2)).toBe("punktet (1,25; −2)");
    expect(boardGraphLabel("bunnpunkt", 1, -2)).toBe("bunnpunkt (1; −2)");
    expect(boardGraphLabel("hull", 2, 4, true)).toBe("hull ved x = 2");
    expect(boardGraphLabel("L", 2, 4, true)).toBe("hull ved x = 2");
    expect(boardGraphLabel("kurven(2, 4)", 2, 4, true)).toBe("hull ved x = 2");
    expect(boardGraphLabel("hull", 2, 4, true, "g")).toBe("hull på kurven g ved x = 2");
  });

  it("brings the board into view from the answer, with the lines lit", () => {
    const show = vi.fn();
    render(
      <BoardContext.Provider value={{ boards: [board], show }}>
        <BoardMention id="t-1" />
      </BoardContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Linje 4" }));
    expect(show).toHaveBeenCalledWith("t-1", [4]);
  });

  it("lists the lines with their status, lets the student point, and sends the filled-in gap", () => {
    const point = vi.fn<(p: Pointer) => void>();
    const ask = vi.fn<(text: string, p: Pointer) => void>();
    render(<BoardList board={board} onPoint={point} onAsk={ask} />);
    expect(screen.getByText("Linje 3 · riktig")).toBeInTheDocument();
    // The check is typeset, never shown as CAS code: (x²)' = 2x.
    const check = screen.getByText(/Sjekket med CAS/);
    expect(check.querySelector(".katex annotation")).toHaveTextContent("(x^{2})' = 2 x");
    expect(check.querySelector("code")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pek på linje 2" }));
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "board", board: "t-1", line: 2, latex: "(u v)' = u'v + uv'" });
    fireEvent.change(screen.getByLabelText("Skriv det som mangler i linje 4"), { target: { value: "x^2 e^x" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(ask).toHaveBeenCalledWith("Mitt forslag til linje 4: x^2 e^x", expect.objectContaining({ target: "board", line: 4 }), "x^2 e^x");
  });

  it("puts «Riktig» only on a line with the check the CAS confirmed, and shows that check", () => {
    const unchecked: Board = { ...board, lines: [{ latex: "u' = 2x", status: "riktig" }], marks: [] };
    const { unmount } = render(<BoardView board={board} zoom={1} pointer={null} flash={null} onPoint={null} onAsk={null} />);
    const badge = screen.getByText("Riktig").closest("summary")!;
    expect(badge).toHaveAttribute("title", "Vis hva som ble sjekket med CAS");
    const details = badge.closest("details")!;
    expect(details).toHaveTextContent("Sjekket med CAS:");
    expect(details.querySelector(".katex annotation")).toHaveTextContent("(x^{2})' = 2 x");
    expect(details.querySelector("code")).toBeNull();
    unmount();

    const drawn = render(<BoardView board={unchecked} zoom={1} pointer={null} flash={null} onPoint={null} onAsk={null} />);
    expect(screen.queryByText("Riktig")).toBeNull();
    drawn.unmount();
    render(<BoardList board={unchecked} onPoint={null} onAsk={null} />);
    expect(screen.getByText("Linje 1")).toBeInTheDocument();
    expect(screen.queryByText(/Sjekket med CAS/)).toBeNull();
  });

  it("draws a board saved with the old «feil» status as a line without one, keeping its note", () => {
    const saved = { ...board, lines: [{ latex: "f'(x) = 2x e^x", status: "feil", note: "fra bildet ditt" }], marks: [] } as unknown as Board;
    expect(notableLines(saved)).toEqual([]);
    const drawn = render(<BoardView board={saved} zoom={1} pointer={null} flash={null} onPoint={null} onAsk={null} />);
    expect(screen.getByText("fra bildet ditt")).toBeInTheDocument();
    expect(screen.queryByText(/se på denne|feil|Riktig/i)).toBeNull();
    drawn.unmount();
    render(<BoardList board={saved} onPoint={null} onAsk={null} />);
    expect(screen.getByText("Linje 1")).toBeInTheDocument();
    expect(screen.getByText("fra bildet ditt")).toBeInTheDocument();
    expect(screen.queryByText(/se på denne|feil|Riktig/i)).toBeNull();
  });

  it("gives an answer the server turned down back to the gap it was typed in", () => {
    const ask = vi.fn<(text: string, p: Pointer, gap?: string) => void>();
    const view = (returned: ReturnedGap | null) => (
      <ReturnedGapContext.Provider value={returned}>
        <BoardView board={board} zoom={1} pointer={null} flash={null} onPoint={vi.fn()} onAsk={ask} />
      </ReturnedGapContext.Provider>
    );
    const { rerender } = render(view(null));
    const gap = screen.getByRole("textbox", { name: /Din tur: skriv det som mangler i linje 4/ });
    fireEvent.change(gap, { target: { value: "x^2 e^x" } });
    fireEvent.keyDown(gap, { key: "Enter" });
    expect(ask).toHaveBeenCalledWith("Mitt forslag til linje 4: x^2 e^x", expect.objectContaining({ line: 4 }), "x^2 e^x");
    expect(gap).toHaveValue("");
    // Another board's or line's answer doesn't land here.
    rerender(view({ board: "t-2", line: 4, value: "feil tavle", nonce: 1 }));
    expect(gap).toHaveValue("");
    rerender(view({ board: "t-1", line: 4, value: "x^2 e^x", nonce: 2 }));
    expect(gap).toHaveValue("x^2 e^x");
    // The same answer turned down again comes back again.
    fireEvent.change(gap, { target: { value: "" } });
    rerender(view({ board: "t-1", line: 4, value: "x^2 e^x", nonce: 3 }));
    expect(gap).toHaveValue("x^2 e^x");
  });
});

/** The board as the panel shows it, with the pointer kept as the chat page keeps it. */
function PointableBoard({ board, onAsk }: { board: Board; onAsk: (text: string, p: Pointer) => void }) {
  const [pointer, setPointer] = useState<Pointer | null>(null);
  return <BoardView board={board} zoom={1} pointer={pointer} flash={null} onPoint={setPointer} onAsk={onAsk} />;
}

describe("the board from the keyboard", () => {
  const split: Board = { kind: "board", id: "t-9", lines: [{ latex: "u = x^2 \\to u' = 2x" }], marks: [] };

  it("makes each part of a line a button, points at it by its place, and moves focus into the popover and back", () => {
    const ask = vi.fn<(text: string, p: Pointer) => void>();
    render(<PointableBoard board={split} onAsk={ask} />);
    const parts = screen.getAllByRole("button", { name: /^Pek på denne delen av linje 1/ });
    expect(parts).toHaveLength(2);
    const part = parts[1];
    part.focus();
    fireEvent.click(part);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hva betyr dette?" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(part);

    fireEvent.click(part);
    fireEvent.click(screen.getByRole("button", { name: "Hvorfor blir det sånn?" }));
    const latex = split.lines[0].latex;
    expect(ask).toHaveBeenCalledWith("Hvorfor blir det sånn?", {
      kind: "pointer", target: "board", board: "t-9", line: 1, start: latex.indexOf("u'"), end: latex.length, latex: "u' = 2x",
    });
  });

  it("keeps focus in the popover when the message input is on the page too, and gives it back on close", () => {
    function WithInput() {
      const [pointer, setPointer] = useState<Pointer | null>(null);
      return (
        <>
          <BoardView board={split} zoom={1} pointer={pointer} flash={null} onPoint={setPointer} onAsk={vi.fn()} />
          <ChatInput
            onSend={vi.fn()}
            onStop={vi.fn()}
            onImageSelect={vi.fn()}
            onImageClear={vi.fn()}
            onImageError={vi.fn()}
            imagePreviewUrl={null}
            pointer={pointer}
            onPointerClear={() => setPointer(null)}
          />
        </>
      );
    }
    // A laptop: the input takes focus on its own when the student points, unless the popover has it.
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    render(<WithInput />);
    const line = screen.getByRole("button", { name: "Pek på linje 1" });
    line.focus();
    fireEvent.click(line);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hva betyr dette?" }));
    fireEvent.click(screen.getByRole("button", { name: "Lukk" }));
    expect(document.activeElement).toBe(line);
    vi.unstubAllGlobals();
  });

  it("moves a crosshair over the graph with the arrow keys, and points there with Enter", () => {
    const ask = vi.fn();
    const withGraph: Board = {
      kind: "board",
      id: "t-8",
      lines: [],
      marks: [],
      graph: { kind: "figure", id: "t-8-g", x: [0, 4], y: [0, 4], curves: [{ label: "f", expression: "x", segments: [[[0, 0], [4, 4]]] }], points: [], lines: [] },
    };
    render(<PointableBoard board={withGraph} onAsk={ask} />);
    const plot = screen.getByRole("group", { name: /Flytt siktet med piltastene/ });
    plot.focus();
    fireEvent.keyDown(plot, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(plot, { key: "ArrowUp", shiftKey: true });
    expect(screen.getByText(/Siktet står ved x ≈ 2,4, y ≈ 2,4/)).toBeInTheDocument();
    fireEvent.keyDown(plot, { key: "Enter" });
    expect(screen.getByRole("dialog")).toHaveTextContent("punktet (2,4; 2,4)");
    // The plot is SVG, not HTML: focus still goes back to it when the popover closes.
    expect(plot).toBeInstanceOf(SVGElement);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(plot);
  });

  it("lists a hole on the board by its x value only", () => {
    const holed: Board = {
      kind: "board",
      id: "t-9",
      lines: [],
      marks: [],
      graph: { kind: "figure", id: "t-9-g", x: [0, 4], y: [0, 7], curves: [{ label: "f", expression: "x+2", segments: [] }], points: [{ label: "hull", x: 2, y: 4, open: true }], lines: [] },
    };
    const point = vi.fn();
    const { container } = render(<BoardList board={holed} onPoint={point} onAsk={null} />);
    expect(container.textContent).toContain("Hull ved x = 2");
    expect(container.textContent).not.toMatch(/\(2[;,] 4\)/);
    fireEvent.click(screen.getByRole("button", { name: "Pek på hull ved x = 2" }));
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "board-graph", board: "t-9", label: "hull", x: 2, y: 4, point: 0, open: true });
  });

  it("names the hole under the crosshair by its x value only, and Enter points at it", () => {
    const ask = vi.fn();
    const holed: Board = {
      kind: "board",
      id: "t-10",
      lines: [],
      marks: [],
      graph: { kind: "figure", id: "t-10-g", x: [0, 4], y: [0, 8], curves: [{ label: "f", expression: "x+2", segments: [] }], points: [{ label: "hull", x: 2, y: 4, open: true, on: "f" }], lines: [] },
    };
    const { container } = render(<PointableBoard board={holed} onAsk={ask} />);
    const plot = screen.getByRole("group", { name: /Flytt siktet med piltastene/ });
    const said = () => container.querySelector("[aria-live=polite].sr-only")!.textContent;
    plot.focus();
    // From the middle (2; 4), which is the hole.
    fireEvent.keyDown(plot, { key: "ArrowUp" });
    fireEvent.keyDown(plot, { key: "ArrowDown" });
    expect(said()).toBe("Siktet står ved hull ved x = 2.");
    // Above it, at its x: no height.
    fireEvent.keyDown(plot, { key: "ArrowUp", shiftKey: true });
    expect(said()).toBe("Siktet står ved x ≈ 2.");
    fireEvent.keyDown(plot, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(plot, { key: "Enter" });
    expect(screen.getByRole("dialog")).toHaveTextContent("hull ved x = 2");
    expect(screen.getByRole("dialog").textContent).not.toMatch(/punktet|\(2/);
  });

  it("says a saved graph can't be drawn instead of drawing it", () => {
    render(<Graph figure={{ kind: "figure", id: "g1", x: [0, 1], y: [1e15, 1e15 + 1], curves: [{ label: "f", expression: "x", segments: [] }], points: [], lines: [] }} />);
    expect(screen.getByText(/kan ikke tegnes for dette området/)).toBeInTheDocument();
  });
});

describe("the board beside the conversation", () => {
  const withBoard = [{ id: "a", role: "assistant", parts: [{ type: "data-board", id: "t-1", data: board }] }] as ChatUIMessage[];

  it("keeps the conversation and the input when the first board comes, and shows the reply after a question", () => {
    const layout = (messages: ChatUIMessage[], busy = false) => (
      <BoardLayout messages={messages} pointer={null} onPoint={null} onAsk={null} busy={busy}>
        <p>Samtalen</p>
        <input aria-label="Melding" defaultValue="" />
      </BoardLayout>
    );
    const { container, rerender } = render(layout([]));
    const input = screen.getByRole("textbox", { name: "Melding" });
    fireEvent.change(input, { target: { value: "utkast" } });
    rerender(layout(withBoard));
    expect(screen.getByRole("textbox", { name: "Melding" })).toBe(input);
    expect(input).toHaveValue("utkast");

    const root = container.querySelector(".tavle-oppsett")!;
    // A new board gets the dot on «Tavle».
    fireEvent.click(screen.getByRole("button", { name: /^Tavle\s*\(ny\)/ }));
    expect(root.getAttribute("data-tab")).toBe("board");
    act(() => rerender(layout(withBoard, true)));
    expect(root.getAttribute("data-tab")).toBe("chat");
  });

  const three = ["t-a", "t-b", "t-c"].map((id) => ({
    id,
    role: "assistant",
    parts: [{ type: "data-board", id, data: { ...board, id } }],
  })) as ChatUIMessage[];
  const stepping = (messages: ChatUIMessage[], returned: ReturnedGap | null = null) => (
    <ReturnedGapContext.Provider value={returned}>
      <BoardLayout messages={messages} pointer={null} onPoint={null} onAsk={null} busy={false}>
        <input aria-label="Melding" />
      </BoardLayout>
    </ReturnedGapContext.Provider>
  );
  const gap = () => screen.getByRole("textbox", { name: /linje 4/ });
  const previous = () => screen.getByRole("button", { name: "Forrige tavle" });
  const next = () => screen.getByRole("button", { name: "Neste tavle" });
  const press = (button: HTMLElement) => {
    button.focus();
    fireEvent.click(button);
  };

  it("keeps the step buttons while stepping between boards, and moves focus off the one that gets disabled", () => {
    render(stepping(three));
    const [back, forward] = [previous(), next()];
    press(back);
    expect(previous()).toBe(back);
    expect(document.activeElement).toBe(back);
    press(back);
    expect(back).toBeDisabled();
    expect(document.activeElement).toBe(forward);
    press(forward);
    expect(document.activeElement).toBe(forward);
    press(forward);
    expect(next()).toBe(forward);
    expect(forward).toBeDisabled();
    expect(document.activeElement).toBe(back);
  });

  it("keeps what is typed in each board's gap, on the board and in the list", () => {
    const { rerender } = render(stepping(three));
    fireEvent.change(gap(), { target: { value: "tredje" } });
    press(previous());
    expect(gap()).toHaveValue("");
    fireEvent.change(gap(), { target: { value: "andre" } });
    press(next());
    expect(gap()).toHaveValue("tredje");
    fireEvent.click(screen.getAllByRole("button", { name: "Vis som liste" })[0]);
    expect(gap()).toHaveValue("tredje");
    expect(gap()).toHaveAttribute("placeholder", "Skriv svaret");
    press(previous());
    expect(gap()).toHaveValue("andre");

    // An answer turned down comes back once: what the student then writes over it stays.
    rerender(stepping(three, { board: "t-b", line: 4, value: "avvist", nonce: 1 }));
    expect(gap()).toHaveValue("avvist");
    fireEvent.change(gap(), { target: { value: "rettet" } });
    press(next());
    press(previous());
    expect(gap()).toHaveValue("rettet");
  });
});

describe("an old board read under the board v2", () => {
  it("offers nothing to do: no gap to fill, no «Din tur», no line buttons", () => {
    render(<BoardView board={board} zoom={1} pointer={null} flash={null} onPoint={null} onAsk={null} readOnly />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Din tur")).toBeNull();
    expect(screen.queryByRole("button", { name: /Pek på linje/ })).toBeNull();
    // The lines are all there, the gap as a box (drawn, not spelt out).
    expect(document.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(board.lines.length);
    expect([...document.querySelectorAll(".katex-html")].map((e) => e.textContent).join(" ")).not.toContain("square");
  });
});
