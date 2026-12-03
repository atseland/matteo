"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import type { BoardView, LegendEntry } from "@/lib/board/content";
import { ROLE_STYLES } from "@/lib/board/palette";
import { BoardTex } from "./BoardTex";
import { CanvasContext, type CanvasState } from "./context";
import { Field } from "./Fields";
import { columnsOf, markDescriptions, placeNotes, type GraphField } from "./layout";
import { MarkLayer } from "./MarkLayer";
import { drawMarks, targetPaths, type Highlight } from "./marks";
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
  /** Sends the student's answer to a gap. Without it the board is only looked at, and a gap is an empty box. */
  onGapSubmit?: (gap: string, answer: string) => void;
  /** An answer is on its way: «Svar» waits. */
  gapBusy?: boolean;
  /** Draws a graph field; without it the field says what the graph will show. */
  renderGraph?: (field: GraphField) => ReactNode;
  label?: string;
};

/**
 * The tutor's canvas. Code places the fields: two columns when the board is wide, one in the order they arrived when
 * it is narrow. Over (and behind) them lies the mark layer, anchored to the terms' ids and measured again whenever the
 * board changes or reflows, so a mark follows its term onto a phone.
 */
export function Canvas({ view, highlights = NO_HIGHLIGHTS, onGapSubmit, gapBusy = false, renderGraph, label = "Tavla" }: CanvasProps) {
  const root = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const wide = useWide(root);

  const placement = useMemo(() => placeNotes(view), [view]);
  const descriptions = useMemo(() => markDescriptions(view), [view]);
  const paths = useMemo(() => targetPaths(view.marks, highlights, [...placement.notes.values()].flat()), [view, highlights, placement]);
  const content = useMemo(() => ({ view, highlights, wide }), [view, highlights, wide]);
  const measured = useBoardMeasurement(root, paths, content, wide !== null);
  const drawing = useMemo(() => (measured ? drawMarks(view.marks, highlights, measured, wide === true) : null), [view, highlights, measured, wide]);

  const state: CanvasState = {
    notes: placement.notes,
    descriptions,
    highlights,
    gap: {
      boxes: measured?.gaps ?? {},
      drafts,
      setDraft: (gap, value) => setDrafts((d) => ({ ...d, [gap]: value })),
      submit: onGapSubmit ?? null,
      busy: gapBusy,
      names: view.legend.map((l) => l.name),
    },
  };

  const columns = wide ? columnsOf(placement.fields) : null;
  const field = (f: (typeof placement.fields)[number]) => <Field key={f.id} field={f} renderGraph={renderGraph} />;

  return (
    <CanvasContext.Provider value={state}>
      <div ref={root} className="lerret" data-wide={wide || undefined} role="region" aria-label={label}>
        <MarkLayer layer="back" shapes={drawing?.back ?? []} />
        {columns ? (
          <div className="lerret-kolonner">
            <div className="lerret-kolonne">{columns.left.map(field)}</div>
            <div className="lerret-kolonne">{columns.right.map(field)}</div>
          </div>
        ) : (
          <div className="lerret-kolonne lerret-en">{placement.fields.map(field)}</div>
        )}
        {view.legend.length > 0 && <Legend entries={view.legend} />}
        <MarkLayer layer="front" shapes={drawing?.front ?? []} />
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
