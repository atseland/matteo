"use client";

import { createContext, useContext } from "react";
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
