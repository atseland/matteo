"use client";

import { createContext, useContext, useState } from "react";
import type { Board } from "@/lib/ui-types";

/** The boards of the conversation on screen, and a way to bring one (and some of its lines) into view. */
export type BoardApi = {
  /** Oldest first; the newest is the one the panel shows unless the student steps back. */
  boards: Board[];
  /** Show the board, light up these lines (numbers from 1), and on a phone switch to it. */
  show: (boardId: string, lines?: number[]) => void;
};

export const BoardContext = createContext<BoardApi | null>(null);

export const useBoards = () => useContext(BoardContext);

/**
 * A filled-in gap the server turned down, given back to the gap it came from so the student's answer isn't lost.
 * `nonce` tells one return from the next, so the same answer can come back twice.
 */
export type ReturnedGap = { board: string; line: number; value: string; nonce: number };

export const ReturnedGapContext = createContext<ReturnedGap | null>(null);

/**
 * What the student types in the gap of a «din tur» line (on the board or in the list). Cleared when sent; an answer
 * the server turned down comes back here, also to a gap that is drawn only after it was turned down.
 */
export function useGapDraft(board: string, line: number) {
  const returned = useContext(ReturnedGapContext);
  const [value, setValue] = useState("");
  const [restored, setRestored] = useState<number | null>(null);
  if (returned && returned.nonce !== restored && returned.board === board && returned.line === line) {
    setRestored(returned.nonce);
    setValue(returned.value);
  }
  return [value, setValue] as const;
}
