"use client";

import { createContext, useContext } from "react";
import type { Rect } from "./geometry";
import type { Note } from "./layout";
import type { Highlight } from "./marks";
import type { ReadingReviewState } from "./ReadingReview";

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
  gap: {
    boxes: Readonly<Record<string, Rect & { of: string }>>;
    drafts: ReadonlyMap<string, string>;
    setDraft: (gap: string, value: string) => void;
    /** Null when answers can't be sent (a board that is only looked at): the gap is then a box. */
    submit: ((gap: string, value: string) => void) | null;
    busy: boolean;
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
