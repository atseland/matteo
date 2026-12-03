"use client";

import { useEffect, useRef, useState } from "react";
import { prefersLessMotion } from "@/lib/client/display";
import type { Board } from "@/lib/ui-types";
import { useBoards } from "./BoardContext";
import { BoardView } from "./BoardView";
import { notableLines } from "./labels";

function TargetIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" className="shrink-0">
      <circle cx="10" cy="10" r="8" fill="none" stroke="var(--accent)" strokeWidth="2" />
      <circle cx="10" cy="10" r="3" fill="var(--accent)" />
    </svg>
  );
}

const chip =
  "inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

/**
 * Where the tutor wrote on the board, the answer says so: «Vis på tavla: Linje 2 · Linje 5». A tap brings the board
 * into view (on a phone, switches to it) and lights those lines up. Beside the board v2, where the old board has no
 * panel, the board opens under the answer instead, to read.
 */
export function BoardMention({ id }: { id: string }) {
  const api = useBoards();
  const board = api?.boards.find((b) => b.id === id);
  if (!api || !board) return null;
  return api.inline ? <InlineMention board={board} /> : <Mention board={board} show={(lines) => api.show(id, lines)} />;
}

function Mention({ board, show, expanded }: { board: Board; show: (lines?: number[]) => void; expanded?: boolean }) {
  const lines = notableLines(board);
  return (
    <div className="not-prose my-3 flex flex-wrap items-center gap-2 text-[15px]">
      <span className="text-[var(--text-secondary)]">Vis på tavla:</span>
      {lines.length > 0 ? (
        lines.map((n) => (
          <button key={n} type="button" className={chip} aria-expanded={expanded} onClick={() => show([n])}>
            <TargetIcon />
            Linje {n}
          </button>
        ))
      ) : (
        <button type="button" className={chip} aria-expanded={expanded} onClick={() => show()}>
          <TargetIcon />
          {board.graph && !board.lines.length ? "Grafen" : board.title ?? "Tavla"}
        </button>
      )}
    </div>
  );
}

/** A board from before the board v2, opened under its answer to read (no pointing, no gaps to answer). */
function InlineMention({ board }: { board: Board }) {
  const [flash, setFlash] = useState<{ lines: number[]; nonce: number } | null>(null);
  const nonce = useRef(0);
  const opened = useRef<HTMLDivElement>(null);
  // Opened, it comes into view under its answer.
  useEffect(() => {
    if (!flash) return;
    const frame = requestAnimationFrame(() => opened.current?.scrollIntoView({ block: "nearest", behavior: prefersLessMotion() ? "auto" : "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [flash]);
  return (
    <>
      <Mention board={board} expanded={flash !== null} show={(lines = []) => setFlash({ lines, nonce: ++nonce.current })} />
      {flash && (
        <div ref={opened} data-board-inline="" className="not-prose my-3 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex justify-end px-2 pt-2">
            <button type="button" className={chip} onClick={() => setFlash(null)}>
              Skjul tavla
            </button>
          </div>
          <BoardView board={board} zoom={1} pointer={null} flash={flash} onPoint={null} onAsk={null} readOnly />
        </div>
      )}
    </>
  );
}
