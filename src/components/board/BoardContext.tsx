"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { Board } from "@/lib/ui-types";

/** The boards of the conversation on screen, and a way to bring one (and some of its lines) into view. */
export type BoardApi = {
  /** Oldest first; the newest is the one the panel shows unless the student steps back. */
  boards: Board[];
  /** Show the board, light up these lines (numbers from 1), and on a phone switch to it. */
  show: (boardId: string, lines?: number[]) => void;
  /** No panel (beside the board v2): a mention opens its board under the answer, to read. */
  inline?: boolean;
};

export const BoardContext = createContext<BoardApi | null>(null);

export const useBoards = () => useContext(BoardContext);

/**
 * A filled-in gap the server turned down, given back to the gap it came from so the student's answer isn't lost.
 * `nonce` tells one return from the next, so the same answer can come back twice.
 */
export type ReturnedGap = { board: string; line: number; value: string; nonce: number };

export const ReturnedGapContext = createContext<ReturnedGap | null>(null);

/** What the student has typed in a gap, and the nonce of the last returned answer it took back. */
export type GapDraft = { value: string; returned: number | null };

/** The drafts of the page's gaps by board and line, so they outlive a gap that is taken off the screen. */
export const GapDraftsContext = createContext<Map<string, GapDraft> | null>(null);

/**
 * What the student types in the gap of a «din tur» line (on the board or in the list), kept while the page is open.
 * Cleared when sent; an answer the server turned down comes back here, also to a gap that is drawn only after it was
 * turned down.
 */
export function useGapDraft(board: string, line: number) {
  const drafts = useContext(GapDraftsContext);
  const returned = useContext(ReturnedGapContext);
  const key = `${board}:${line}`;
  const [draft, setDraft] = useState<GapDraft>(() => drafts?.get(key) ?? { value: "", returned: null });
  if (returned && returned.nonce !== draft.returned && returned.board === board && returned.line === line) {
    setDraft({ value: returned.value, returned: returned.nonce });
  }
  useEffect(() => {
    drafts?.set(key, draft);
  }, [drafts, key, draft]);
  const setValue = (value: string) => {
    // Stored at once too: the gap may leave the screen in the same update.
    drafts?.set(key, { ...draft, value });
    setDraft((d) => ({ ...d, value }));
  };
  return [draft.value, setValue] as const;
}
