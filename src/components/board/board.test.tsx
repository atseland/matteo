// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Board, Pointer } from "@/lib/ui-types";
import { BoardContext } from "./BoardContext";
import { boardsIn } from "./BoardLayout";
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
