"use client";

import type { Rect } from "./geometry";

export type GapProps = {
  /** Where the line stands, for the box's name: «linje 3». */
  line: number;
  /** The box in the formula, relative to the line; until it is measured the button stands below the line. */
  box: Rect | null;
  /** The chat input answers this gap now (its chip names it). */
  active: boolean;
  /** Something is typed in the chat input and fills the box. */
  filled: boolean;
  onActivate: () => void;
};

/**
 * The gap the student fills, answered from the chat input (one place to answer): the box in the formula is a button
 * that hands the chat input this gap. What is typed there fills the box as it is typed (Lines). The box is one stop
 * for the keyboard, and pointing at it on the board takes the student to the input.
 */
export function Gap({ line, box, active, filled, onActivate }: GapProps) {
  return (
    <button
      type="button"
      className="lerret-luke-knapp"
      data-placed={box ? "" : undefined}
      data-block={box ? undefined : ""}
      style={box ? { left: box.x, top: box.y, width: box.w, height: box.h } : undefined}
      aria-label={`Luka i linje ${line}${filled ? ", fylt ut fra chatten" : ""}: svar i chatfeltet`}
      aria-pressed={active}
      onClick={onActivate}
    >
      {!box && <span>Svar på luka i chatten</span>}
    </button>
  );
}
