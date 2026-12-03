// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Graph } from "@/components/chat/Graph";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Board, Pointer } from "@/lib/ui-types";
import { BoardContext } from "./BoardContext";
import { BoardLayout, boardsIn } from "./BoardLayout";
import { BoardView } from "./BoardView";
import { BoardList } from "./BoardList";
import { BoardMention } from "./BoardMention";
import { boardGraphLabel, notableLines } from "./labels";

const board: Board = {
  kind: "board",
  id: "t-1",
  title: "Oppgave 3",
  lines: [
    { latex: "f(x) = x^2 e^x" },
    { latex: "(u v)' = u'v + uv'" },
    { latex: "u' = 2x", status: "riktig" },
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
    fireEvent.click(screen.getByRole("button", { name: "Pek på linje 2" }));
    expect(point).toHaveBeenCalledWith({ kind: "pointer", target: "board", board: "t-1", line: 2, latex: "(u v)' = u'v + uv'" });
    fireEvent.change(screen.getByLabelText("Skriv det som mangler i linje 4"), { target: { value: "x^2 e^x" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(ask).toHaveBeenCalledWith("Mitt forslag til linje 4: x^2 e^x", expect.objectContaining({ target: "board", line: 4 }));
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
});
