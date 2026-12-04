"use client";

import { useMemo, useRef, type ReactNode } from "react";
import type { BoardView, LegendEntry } from "@/lib/board/content";
import { ROLE_STYLES } from "@/lib/board/palette";
import { BoardTex } from "./BoardTex";
import { CanvasContext, type CanvasState, type GapDraft } from "./context";
import { Field } from "./Fields";
import { columnRows, columnsOf, describeHighlight, markDescriptions, placeNotes, type GraphField } from "./layout";
import { MarkLayer } from "./MarkLayer";
import type { ReadingReviewState } from "./ReadingReview";
import { drawMarks, targetPaths, type Highlight, type Measurement } from "./marks";
import { useBoardMeasurement } from "./useBoardMeasurement";
import { useWide } from "./useWide";
import "katex/dist/katex.min.css";
import "./canvas.css";

const NO_HIGHLIGHTS: readonly Highlight[] = [];

export type CanvasProps = {
  /** The board as code built it (boardViewSchema); validate a stored one before passing it in. */
  view: BoardView;
  /** The tutor's short glows («uthev»), for as long as they are passed. */
  highlights?: readonly Highlight[];
  /**
   * The student activates a gap's box: the chat input answers that gap. Without it the board is only looked at, and a
   * gap is an empty box.
   */
  onGapActivate?: (gap: string, key: string) => void;
  /** What the chat input holds for the gap it answers: it fills that gap's box as the student types. */
  gapDraft?: GapDraft | null;
  /** Draws a graph field; without it the field says what the graph will show. */
  renderGraph?: (field: GraphField) => ReactNode;
  /** The approval of a photo's reading (board v2): shown under the sheet while it is unconfirmed. */
  reading?: ReadingReviewState | null;
  label?: string;
};

/**
 * The tutor's canvas. Code places the fields: two columns when the board is wide, one in the order they arrived when
 * it is narrow; the fields are one list either way, so a layout change moves nothing in the document (focus and
 * scroll stay). Over (and behind) them lies the mark layer, anchored to the terms' ids and measured again whenever the
 * board changes or reflows, so a mark follows its term onto a phone.
 */
export function Canvas({ view, highlights = NO_HIGHLIGHTS, onGapActivate, gapDraft = null, renderGraph, reading = null, label = "Tavla" }: CanvasProps) {
  const root = useRef<HTMLDivElement>(null);
  const wide = useWide(root);

  const placement = useMemo(() => placeNotes(view), [view]);
  const descriptions = useMemo(() => markDescriptions(view), [view]);
  const paths = useMemo(() => targetPaths(view.marks, highlights, [...placement.notes.values()].flat()), [view, highlights, placement]);
  // The approval under a photo's sheet changes the board's height (editing, a line added): measured again then.
  const reviewShape = reading ? `${reading.editing}:${reading.lines.length}` : "";
  // A gap's box grows with what the student types: the boxes are measured again as it does.
  const draftText = gapDraft?.text ?? "";
  const content = useMemo(() => JSON.stringify([view, highlights, wide, reviewShape, draftText]), [view, highlights, wide, reviewShape, draftText]);
  const two = wide === true && columnsOf(placement.fields) !== null;
  const rowsOf = (m: Measurement | null) => (two && m ? columnRows(placement.fields, m.heights) : null);
  const { value: measured, fresh } = useBoardMeasurement(root, paths, content, wide !== null, (m) => JSON.stringify([[...(rowsOf(m) ?? [])], m?.overwide, m?.checkUnder]));
  const rows = rowsOf(measured);
  const drawing = useMemo(() => (measured ? drawMarks(view.marks, highlights, measured, wide === true) : null), [view, highlights, measured, wide]);

  const state: CanvasState = {
    notes: placement.notes,
    descriptions,
    highlights,
    wide: wide === true,
    overwide: new Set(measured?.overwide),
    checkUnder: new Set(measured?.checkUnder),
    gap: {
      boxes: measured?.gaps ?? {},
      draft: onGapActivate ? gapDraft : null,
      activate: onGapActivate ?? null,
      names: view.legend.map((l) => l.name),
    },
    reading,
  };

  return (
    <CanvasContext.Provider value={state}>
      <div ref={root} className="lerret" data-wide={wide || undefined} role="region" aria-label={label}>
        <MarkLayer layer="back" shapes={drawing?.back ?? []} stale={!fresh} />
        <div className={`lerret-felter ${two ? "lerret-kolonner" : "lerret-en"}`} data-rows={rows ? "" : undefined}>
          {placement.fields.map((f) => {
            const row = rows?.get(f.id);
            return (
              <div key={f.id} className="lerret-plass" data-column={f.column} style={row ? { gridRow: `${row.start} / span ${row.span}` } : undefined}>
                <Field field={f} renderGraph={renderGraph} />
              </div>
            );
          })}
        </div>
        {view.legend.length > 0 && <Legend entries={view.legend} />}
        <MarkLayer layer="front" shapes={drawing?.front ?? []} stale={!fresh} />
        {/* The glows are only drawn: each is said when it starts. */}
        <div className="sr-only" role="status" aria-atomic="false">
          {highlights.map((h) => (
            <p key={`${h.id} ${h.target} ${h.word ?? ""}`}>{describeHighlight(view, h)}</p>
          ))}
        </div>
      </div>
    </CanvasContext.Provider>
  );
}

/** The roles under the board («u = x²»), in their colours and signs, so the colours are never the only clue. */
function Legend({ entries }: { entries: readonly LegendEntry[] }) {
  return (
    <ul className="lerret-roller" aria-label="Fargene på tavla" data-block="">
      {entries.map((entry) => {
        const sign = ROLE_STYLES[entry.slot].sign;
        return (
          <li key={entry.name} data-r={entry.slot}>
            <BoardTex latex={entry.latex} display={false} />
            {sign && <span className="sr-only">, merket med {sign}</span>}
          </li>
        );
      })}
    </ul>
  );
}
