"use client";

import { useBoards } from "./BoardContext";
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
 * into view (on a phone, switches to it) and lights those lines up.
 */
export function BoardMention({ id }: { id: string }) {
  const api = useBoards();
  const board = api?.boards.find((b) => b.id === id);
  if (!api || !board) return null;
  const lines = notableLines(board);
  return (
    <div className="not-prose my-3 flex flex-wrap items-center gap-2 text-[15px]">
      <span className="text-[var(--text-secondary)]">Vis på tavla:</span>
      {lines.length > 0 ? (
        lines.map((n) => (
          <button key={n} type="button" className={chip} onClick={() => api.show(id, [n])}>
            <TargetIcon />
            Linje {n}
          </button>
        ))
      ) : (
        <button type="button" className={chip} onClick={() => api.show(id)}>
          <TargetIcon />
          {board.graph && !board.lines.length ? "Grafen" : board.title ?? "Tavla"}
        </button>
      )}
    </div>
  );
}
