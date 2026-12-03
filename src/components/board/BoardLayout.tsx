"use client";

import { Children, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Board, Pointer } from "@/lib/ui-types";
import { BoardContext, GapDraftsContext, type BoardApi, type GapDraft } from "./BoardContext";
import { BoardPanel, type PanelState } from "./BoardPanel";
import type { Ask } from "./BoardView";

/** The boards in a list of messages, oldest first. A board sent again while streaming replaces its earlier copy. */
export function boardsIn(messages: ChatUIMessage[]): Board[] {
  const byId = new Map<string, Board>();
  for (const m of messages) for (const p of m.parts) if (p.type === "data-board") byId.set(p.data.id, p.data);
  return [...byId.values()];
}

/**
 * The boards of a conversation answered before the board v2 was turned on, for a page that shows the board v2: their
 * mentions («Vis på tavla») open each board under its answer, to read, so turning v2 on hides none of them.
 */
export function InlineBoards({ messages, children }: { messages: ChatUIMessage[]; children: ReactNode }) {
  const boards = useMemo(() => boardsIn(messages), [messages]);
  const api = useMemo<BoardApi>(() => ({ boards, show: () => {}, inline: true }), [boards]);
  return <BoardContext.Provider value={api}>{children}</BoardContext.Provider>;
}

/**
 * The conversation with its board. On a laptop the board is a panel to the right of the conversation (which keeps its
 * input); on a phone, and on narrow screens, a «Samtale | Tavle» switch shows one or the other above the input. Until
 * the tutor has written on a board, the conversation looks as it always did.
 *
 * The children are the conversation's column as the chat page lays it out: the last child is the input, which stays
 * below the conversation (and below the board on a phone); the others are the conversation. Their parents are the
 * same with and without a board, and CSS alone switches the layout (globals.css, .tavle-oppsett), so the first board
 * doesn't remount the conversation or the input: the draft, the focus and the scroll stay.
 */
export function BoardLayout({
  messages,
  pointer,
  onPoint,
  onAsk,
  busy,
  children,
}: {
  messages: ChatUIMessage[];
  pointer: Pointer | null;
  onPoint: ((pointer: Pointer) => void) | null;
  onAsk: Ask;
  /** The tutor is answering: on a phone the conversation comes into view, with the answer, its progress and errors. */
  busy: boolean;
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
  const [drafts] = useState(() => new Map<string, GapDraft>());
  // Boards the student has had in view; a newer one on the other tab gets a dot on «Tavle».
  const [seen, setSeen] = useState(() => boardsIn(messages).length);

  // A question sent from the board tab (a quick question, a gap, the input below the board): the reply, its progress
  // and any error are in the conversation, so it comes into view. A new board in the reply gets the dot on «Tavle».
  const [wasBusy, setWasBusy] = useState(busy);
  if (busy !== wasBusy) {
    setWasBusy(busy);
    if (busy && tab === "board") setTab("chat");
  }

  const newest = boards.at(-1);
  const index = Math.max(0, chosen ? boards.findIndex((b) => b.id === chosen) : boards.length - 1);
  const board = boards[index] ?? newest;
  const unseen = boards.length > seen && tab === "chat";

  // Focus follows the student to the board and back: into the panel when sent there, and to «Vis tavla» (or what sent
  // them) when it is hidden.
  const panelRef = useRef<HTMLElement>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  /** Move focus once React has drawn what was just shown (the panel, or «Vis tavla»). */
  const focusSoon = useCallback(
    (to: "panel" | "show") =>
      requestAnimationFrame(() => {
        if (to === "panel") return panelRef.current?.focus({ preventScroll: true });
        const back = returnTo.current?.isConnected ? returnTo.current : showButton.current;
        returnTo.current = null;
        back?.focus();
      }),
    []
  );

  const showBoardTab = useCallback(() => {
    setTab("board");
    setSeen(boards.length);
  }, [boards.length]);

  const nonce = useRef(0);
  const show = useCallback<BoardApi["show"]>(
    (boardId, lines = []) => {
      if (document.activeElement instanceof HTMLElement) returnTo.current = document.activeElement;
      setChosen(boardId === newest?.id ? null : boardId);
      setHidden(false);
      showBoardTab();
      setFlash({ lines, nonce: ++nonce.current });
      focusSoon("panel");
    },
    [newest?.id, showBoardTab, focusSoon]
  );
  const api = useMemo<BoardApi>(() => ({ boards, show }), [boards, show]);

  const tabButton = (which: "chat" | "board", label: string) => (
    <button
      type="button"
      aria-pressed={tab === which}
      onClick={() => (which === "board" ? showBoardTab() : setTab("chat"))}
      className={`relative min-h-11 rounded-[10px] text-[15px] transition-colors ${
        tab === which
          ? "bg-[var(--tab-selected)] font-semibold text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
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
      <GapDraftsContext.Provider value={drafts}>
        <div
          className="tavle-oppsett min-h-0 flex-1 overflow-hidden"
          data-tab={tab}
          data-hidden={hidden || undefined}
          data-empty={board ? undefined : ""}
        >
          <div
            role="group"
            aria-label="Bytt mellom samtale og tavle"
            className="tavle-bytt mx-3 mb-2 grid grid-cols-2 gap-1 rounded-[14px] bg-[var(--tabs-bg)] p-1 ring-1 ring-inset ring-[var(--tabs-edge)]"
          >
            {board && tabButton("chat", "Samtale")}
            {board && tabButton("board", "Tavle")}
          </div>
          <div className="tavle-samtale flex min-h-0 min-w-0 flex-col">
            {board && hidden && (
              <div className="hidden justify-end px-4 pt-2 lg:flex">
                <button
                  ref={showButton}
                  type="button"
                  onClick={() => {
                    setHidden(false);
                    focusSoon("panel");
                  }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[15px] font-medium hover:bg-[var(--surface-secondary)]"
                >
                  Vis tavla
                </button>
              </div>
            )}
            {conversation}
          </div>
          <div className="tavle-panel flex min-h-0 min-w-0 flex-col lg:border-l lg:border-[var(--border)]">
            {board && (
              <BoardPanel
                sectionRef={panelRef}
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
                onClose={() => {
                  setHidden(true);
                  focusSoon("show");
                }}
              />
            )}
          </div>
          <div className="tavle-input min-w-0">{input}</div>
        </div>
      </GapDraftsContext.Provider>
    </BoardContext.Provider>
  );
}
