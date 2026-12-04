"use client";

import { createContext, useContext } from "react";
import type { Rect } from "./geometry";
import type { Note } from "./layout";
import type { Highlight } from "./marks";
import type { ReadingReviewState } from "./ReadingReview";
import type { OpenGap } from "@/lib/board/gap-reading";

/** What is typed in the chat input for an open gap, with the gap it answers. */
export type GapDraft = { key: string; text: string; gap: OpenGap };

/** What every line and field of one canvas reads. */
export type CanvasState = {
  notes: ReadonlyMap<string, Note[]>;
  /** The marks in words, by the line or field they are read with. */
  descriptions: ReadonlyMap<string, string[]>;
  highlights: readonly Highlight[];
  /** Two columns; with `overwide` and a line's formula it says which measurement a gap's box may come from. */
  wide: boolean;
  /** Lines whose sides don't fit beside each other (measured). */
  overwide: ReadonlySet<string>;
  /** Lines whose ✓ goes under the formula's right end (measured). */
  checkUnder: ReadonlySet<string>;
  gap: {
    boxes: Readonly<Record<string, Rect & { of: string }>>;
    /** What the chat input holds for the gap it answers (by the gap's instance): it fills that gap's box. */
    draft: GapDraft | null;
    /** Hands the chat input a gap; null when answers can't be sent (a board that is only looked at): a gap is a box. */
    activate: ((gap: string, key: string) => void) | null;
    names: readonly string[];
  };
  /** The approval of a photo's reading, under the sheet it belongs to; null when there is nothing to approve here. */
  reading: ReadingReviewState | null;
};

export const CanvasContext = createContext<CanvasState | null>(null);

export function useCanvas(): CanvasState {
  const state = useContext(CanvasContext);
  if (!state) throw new Error("outside a Canvas");
  return state;
}
