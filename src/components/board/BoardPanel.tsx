"use client";

import { useLayoutEffect, useRef, type Ref } from "react";
import type { Board, Pointer } from "@/lib/ui-types";
import { BoardList } from "./BoardList";
import { BoardView, type Ask } from "./BoardView";

const ZOOMS = [0.75, 0.9, 1, 1.25, 1.5, 1.75, 2];

const roundButton =
  "flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] disabled:border-[var(--border)] disabled:bg-[var(--surface-secondary)] disabled:text-[var(--text-tertiary)]";
const pill =
  "inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[15px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)]";

function ListIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M9 7h11M9 12h11M9 17h11" />
      <circle cx="4.5" cy="7" r="1" fill="currentColor" />
      <circle cx="4.5" cy="12" r="1" fill="currentColor" />
      <circle cx="4.5" cy="17" r="1" fill="currentColor" />
    </svg>
  );
}

function Chevron({ left }: { left?: boolean }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d={left ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

export type PanelState = {
  list: boolean;
  zoom: number;
};

/**
 * The board panel: a header with «Vis som liste» and zoom (on a laptop), the board or its list, and a footer to step
 * between the boards of the conversation.
 */
export function BoardPanel({
  board,
  index,
  count,
  onStep,
  state,
  onState,
  pointer,
  flash,
  onPoint,
  onAsk,
  onClose,
  sectionRef,
}: {
  board: Board;
  /** Which of the conversation's boards this is (from 0), and how many there are. */
  index: number;
  count: number;
  onStep: (index: number) => void;
  state: PanelState;
  onState: (state: PanelState) => void;
  pointer: Pointer | null;
  flash: { lines: number[]; nonce: number } | null;
  onPoint: ((pointer: Pointer) => void) | null;
  onAsk: Ask;
  /** Hide the panel (laptop). */
  onClose?: () => void;
  /** The panel itself, which takes focus when the student is sent to the board. */
  sectionRef?: Ref<HTMLElement>;
}) {
  const zoomAt = ZOOMS.indexOf(state.zoom);
  // The tutor's own count of the steps when it gave one; otherwise which of the conversation's boards this is.
  const position = board.step ? `Steg ${board.step.n} av ${board.step.of}` : count > 1 ? `Tavle ${index + 1} av ${count}` : "";
  // A step to the first or last board disables the button that took it: focus moves on to the other one, rather than
  // falling to the page. The buttons stay mounted from board to board; only the board or list is drawn anew.
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const stepped = useRef<"previous" | "next" | null>(null);
  useLayoutEffect(() => {
    const [used, other] = stepped.current === "previous" ? [previous, next] : [next, previous];
    if (stepped.current && used.current?.disabled) other.current?.focus({ preventScroll: true });
    stepped.current = null;
  }, [index]);
  const step = (direction: "previous" | "next") => {
    stepped.current = direction;
    onStep(direction === "previous" ? index - 1 : index + 1);
  };
  const listToggle = (
    <button type="button" aria-pressed={state.list} onClick={() => onState({ ...state, list: !state.list })} className={pill}>
      {!state.list && <ListIcon />}
      {state.list ? "Vis som tavle" : "Vis som liste"}
    </button>
  );

  return (
    <section ref={sectionRef} tabIndex={-1} aria-label="Tavla" className="flex min-h-0 flex-1 flex-col bg-[var(--board-bg)] outline-none">
      <header className="hidden flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-2.5 lg:flex">
        <h2 className="m-0 text-[17px] font-semibold">Tavla</h2>
        <div className="flex items-center gap-2">
          {listToggle}
          {!state.list && (
            <div role="group" aria-label="Forstørring" className="flex items-center rounded-full border border-[var(--border-hover)] text-[15px]">
              <button
                type="button"
                aria-label="Forminsk tavla"
                disabled={zoomAt <= 0}
                onClick={() => onState({ ...state, zoom: ZOOMS[zoomAt - 1] })}
                className="h-11 w-11 rounded-full text-xl disabled:text-[var(--text-tertiary)]"
              >
                −
              </button>
              <button
                type="button"
                aria-label="Tilbake til 100 %"
                onClick={() => onState({ ...state, zoom: 1 })}
                className="min-h-11 min-w-12 text-center tabular-nums"
              >
                {Math.round(state.zoom * 100)} %
              </button>
              <button
                type="button"
                aria-label="Forstørr tavla"
                disabled={zoomAt >= ZOOMS.length - 1}
                onClick={() => onState({ ...state, zoom: ZOOMS[zoomAt + 1] })}
                className="h-11 w-11 rounded-full text-xl disabled:text-[var(--text-tertiary)]"
              >
                +
              </button>
            </div>
          )}
          {onClose && (
            <button type="button" aria-label="Skjul tavla" onClick={onClose} className={roundButton}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
      </header>

      <div key={board.id} className="min-h-0 flex-1 overflow-y-auto border-y border-[var(--border)] lg:border-y-0">
        {state.list ? (
          <BoardList board={board} onPoint={onPoint} onAsk={onAsk} />
        ) : (
          <BoardView board={board} zoom={state.zoom} pointer={pointer} flash={flash} onPoint={onPoint} onAsk={onAsk} />
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[15px] lg:gap-3 lg:border-t lg:border-[var(--border)] lg:px-5 lg:py-2">
        <div role="group" aria-label="Tavlene i samtalen" className="flex items-center gap-1">
          {count > 1 && (
            <button ref={previous} type="button" aria-label="Forrige tavle" disabled={index <= 0} onClick={() => step("previous")} className={roundButton}>
              <Chevron left />
            </button>
          )}
          {position && (
            <span className="px-2 font-medium" aria-live="polite">
              {position}
            </span>
          )}
          {count > 1 && (
            <button ref={next} type="button" aria-label="Neste tavle" disabled={index >= count - 1} onClick={() => step("next")} className={roundButton}>
              <Chevron />
            </button>
          )}
        </div>
        <div className="lg:hidden">{listToggle}</div>
        {onPoint && !state.list && (
          <p className="m-0 hidden items-center gap-2 text-[var(--text-secondary)] lg:flex">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" className="shrink-0">
              <circle cx="10" cy="10" r="8" fill="none" stroke="var(--accent)" strokeWidth="2" />
              <circle cx="10" cy="10" r="3" fill="var(--accent)" />
            </svg>
            Klikk hvor som helst på tavla for å vise hva du ikke forstår.
          </p>
        )}
      </footer>
    </section>
  );
}
