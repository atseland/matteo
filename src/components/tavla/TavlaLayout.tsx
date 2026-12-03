"use client";

import { Children, useState, type ReactNode } from "react";
import { BoardDockContext } from "./dock";
import "./tavla.css";

/**
 * The conversation with the board v2. On a laptop the board is the main area on the left and the conversation a
 * column on the right; on a phone the board sits on top and the conversation below it, with the input at the bottom.
 * Until the board has something on it, the conversation looks as it always did.
 *
 * The children are the conversation's column as the chat page lays it out: the last child is the input. Their
 * parents are the same with and without a board and CSS alone switches the layout, so the first step doesn't
 * remount the conversation or the input: the draft, the focus and the scroll stay.
 */
export function TavlaLayout({ board, empty, children }: { board: ReactNode; empty: boolean; children: ReactNode }) {
  const parts = Children.toArray(children);
  const input = parts.at(-1);
  const conversation = parts.slice(0, -1);
  // On a phone the board can be folded away to give the conversation the screen.
  const [folded, setFolded] = useState(false);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  return (
    <div className="tavla2" data-empty={empty || undefined} data-folded={folded || undefined}>
      <section className="tavla2-tavle" aria-label="Tavla">
        <div className="tavla2-topp">
          <h2 className="tavla2-tittel">Tavla</h2>
          <button type="button" className="tavla2-brett" aria-expanded={!folded} onClick={() => setFolded((f) => !f)}>
            {folded ? "Vis tavla" : "Skjul tavla"}
          </button>
        </div>
        <BoardDockContext.Provider value={dock}>
          <div className="tavla2-innhold">{board}</div>
        </BoardDockContext.Provider>
        {/* The pointing bar's own place, under what scrolls. */}
        <div ref={setDock} className="tavla2-dokk" />
      </section>
      <div className="tavla2-samtale">
        {/* Focusable so keyboard users can scroll the conversation (WCAG 2.1.1). */}
        <div className="tavla2-meldinger" tabIndex={0} role="region" aria-label="Samtalen">
          {conversation}
        </div>
        <div className="tavla2-input">{input}</div>
      </div>
    </div>
  );
}
