"use client";

import { Children, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Board, Pointer } from "@/lib/ui-types";
import { BoardContext, type BoardApi } from "./BoardContext";
import { BoardPanel, type PanelState } from "./BoardPanel";
import type { Ask } from "./BoardView";

/** The boards in a list of messages, oldest first. A board sent again while streaming replaces its earlier copy. */
export function boardsIn(messages: ChatUIMessage[]): Board[] {
  const byId = new Map<string, Board>();
  for (const m of messages) for (const p of m.parts) if (p.type === "data-board") byId.set(p.data.id, p.data);
  return [...byId.values()];
}

/**
 * The conversation with its board. On a laptop the board is a panel to the right of the conversation (which keeps its
 * input); on a phone, and on narrow screens, a «Samtale | Tavle» switch shows one or the other above the input. Until
 * the tutor has written on a board, the conversation looks as it always did.
 *
 * The children are the conversation's column as the chat page lays it out: the last child is the input, which stays
 * below the conversation (and below the board on a phone); the others are the conversation.
 */
export function BoardLayout({
  messages,
  pointer,
  onPoint,
  onAsk,
  children,
}: {
  messages: ChatUIMessage[];
  pointer: Pointer | null;
  onPoint: ((pointer: Pointer) => void) | null;
  onAsk: Ask;
  children: ReactNode;
}) {
  const parts = Children.toArray(children);
  const input = parts.at(-1);
  const conversation = parts.slice(0, -1);
  const boards = useMemo(() => boardsIn(messages), [messages]);
  // The board the student stepped back to, by id; null follows the newest.
  const [chosen, setChosen] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "board">("chat");
  const [hidden, setHidden] = useState(false);
  const [panel, setPanel] = useState<PanelState>({ list: false, zoom: 1 });
  const [flash, setFlash] = useState<{ lines: number[]; nonce: number } | null>(null);
  // Boards the student has had in view; a newer one on the other tab gets a dot on «Tavle».
  const [seen, setSeen] = useState(() => boardsIn(messages).length);

  const newest = boards.at(-1);
  const index = Math.max(0, chosen ? boards.findIndex((b) => b.id === chosen) : boards.length - 1);
  const board = boards[index] ?? newest;
  const unseen = boards.length > seen && tab === "chat";

  const showBoardTab = useCallback(() => {
    setTab("board");
    setSeen(boards.length);
  }, [boards.length]);

  const nonce = useRef(0);
  const show = useCallback<BoardApi["show"]>(
    (boardId, lines = []) => {
      setChosen(boardId === newest?.id ? null : boardId);
      setHidden(false);
      showBoardTab();
      setFlash({ lines, nonce: ++nonce.current });
    },
    [newest?.id, showBoardTab]
  );
  const api = useMemo<BoardApi>(() => ({ boards, show }), [boards, show]);

  if (!board) {
    return (
      <BoardContext.Provider value={api}>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {conversation}
          {input}
        </div>
      </BoardContext.Provider>
    );
  }

  const tabButton = (which: "chat" | "board", label: string) => (
    <button
      type="button"
      aria-pressed={tab === which}
      onClick={() => (which === "board" ? showBoardTab() : setTab("chat"))}
      className={`relative min-h-11 rounded-[10px] text-[15px] transition-colors ${
        tab === which
          ? "bg-[var(--surface)] font-semibold text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
          : "text-[var(--text-primary)] hover:bg-[var(--surface-tertiary)]"
      }`}
    >
      {label}
      {which === "board" && unseen && (
        <>
          <span aria-hidden="true" className="ml-1.5 inline-block h-2 w-2 rounded-full bg-[var(--accent)] align-middle" />
          <span className="sr-only"> (ny)</span>
        </>
      )}
    </button>
  );

  return (
    <BoardContext.Provider value={api}>
      <div className="tavle-oppsett min-h-0 flex-1 overflow-hidden" data-tab={tab} data-hidden={hidden || undefined}>
        <div
          role="group"
          aria-label="Bytt mellom samtale og tavle"
          className="tavle-bytt mx-3 mb-2 grid grid-cols-2 gap-1 rounded-[14px] bg-[var(--surface-secondary)] p-1"
        >
          {tabButton("chat", "Samtale")}
          {tabButton("board", "Tavle")}
        </div>
        <div className="tavle-samtale flex min-h-0 min-w-0 flex-col">
          {hidden && (
            <div className="hidden justify-end px-4 pt-2 lg:flex">
              <button
                type="button"
                onClick={() => setHidden(false)}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[15px] font-medium hover:bg-[var(--surface-secondary)]"
              >
                Vis tavla
              </button>
            </div>
          )}
          {conversation}
        </div>
        <div className="tavle-panel flex min-h-0 min-w-0 flex-col lg:border-l lg:border-[var(--border)]">
          <BoardPanel
            key={board.id}
            board={board}
            index={index}
            count={boards.length}
            onStep={(i) => {
              setFlash(null);
              setChosen(i >= boards.length - 1 ? null : boards[i].id);
            }}
            state={panel}
            onState={setPanel}
            pointer={pointer}
            flash={flash}
            onPoint={onPoint}
            onAsk={onAsk}
            onClose={() => setHidden(true)}
          />
        </div>
        <div className="tavle-input min-w-0">{input}</div>
      </div>
    </BoardContext.Provider>
  );
}
