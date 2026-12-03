"use client";

import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useGraphsAsTable } from "@/lib/client/display";
import { CurveEquation, MathText } from "@/components/math/Math";
import { describePoint, isPointAt, markedPoint } from "@/lib/graph-data";
import { plottable } from "@/lib/plot";
import type { Figure, Pointer } from "@/lib/ui-types";
import { capitalized, COLORS, DASHES, GraphDrawing, type Plot } from "./GraphDrawing";
import { GraphDescription, GraphTable, GraphTabs, type GraphTab } from "./GraphViews";
import { AnswerIdContext, PointedContext, PointingContext, SHOW_GRAPH_EVENT } from "./pointing";

export { COLORS, DASHES, type Plot };
/** A point as the student reads it. */
export const pointLabel = describePoint;

/** The drawing's size follows the space it has, so text stays readable on a phone; it is never taller than 320 px. */
function useWidth() {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * A graph the tutor drew (vis_graf), which the student can also read as a table of values or in words. In an answer,
 * marked points have a faint ring: tapping one, or the curve, asks about it, and each is also a button under the graph.
 * On the board (`variant="board"`), `overlay` draws on top of it and `onPlotClick` gets a tap anywhere else in the
 * plot; the board has its own legend and its own list of points.
 */
export function Graph({
  figure,
  variant = "answer",
  overlay,
  onPlotClick,
  description,
}: {
  figure: Figure;
  variant?: "answer" | "board";
  overlay?: (plot: Plot) => ReactNode;
  onPlotClick?: (x: number, y: number) => void;
  /** One more sentence for the description, e.g. about the tutor's marker on the board. */
  description?: string;
}) {
  const ask = useContext(PointingContext);
  const { pointer, clear } = useContext(PointedContext);
  const answer = useContext(AnswerIdContext);
  const point = useMemo(
    () => ask && ((p: Pointer) => ask(answer && (p.target === "point" || p.target === "curve") ? { ...p, message: answer } : p)),
    [ask, answer]
  );
  // Graph ids repeat in a long conversation: what is pointed at in another answer isn't marked here.
  const elsewhere = (pointer?.target === "point" || pointer?.target === "curve") && pointer.message && answer && pointer.message !== answer;
  const pointed = elsewhere ? null : pointer;
  const board = variant === "board";
  const asTable = useGraphsAsTable();
  const [chosen, setChosen] = useState<GraphTab | null>(null);
  const tab = chosen ?? (asTable ? "table" : "graph");
  const [ref, width] = useWidth();
  const id = useId();

  // The tutor points at something on the graph: show the drawing, also when the table is open.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const show = () => {
      // Focus inside the table or the words would be hidden with them: it moves to the tab that is now chosen.
      const panel = el.contains(document.activeElement) ? document.activeElement?.closest('[role="tabpanel"]') : null;
      flushSync(() => setChosen("graph"));
      if (panel && panel.id !== `${id}-panel-graph`) document.getElementById(`${id}-tab-graph`)?.focus({ preventScroll: true });
    };
    el.addEventListener(SHOW_GRAPH_EVENT, show);
    return () => el.removeEventListener(SHOW_GRAPH_EVENT, show);
  }, [ref, id]);

  const shell = "not-prose my-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3";

  // A graph saved before ranges were checked can have one that can't be drawn: say so instead of drawing nothing.
  if (!plottable(figure.x) || !plottable(figure.y)) {
    return (
      <figure data-figur={figure.id} className={`${shell} text-sm text-[var(--text-secondary)]`}>
        {figure.title && (
          <figcaption className="mb-1 font-medium text-[var(--text-primary)]">
            <MathText text={figure.title} />
          </figcaption>
        )}
        Grafen til{" "}
        {figure.curves.map((c, i) => (
          <span key={c.label}>
            {i > 0 && ", "}
            <CurveEquation label={c.label} expression={c.expression} />
          </span>
        ))}{" "}
        kan ikke tegnes for dette området.
      </figure>
    );
  }

  const pointing = !board && point;
  const panel = (name: GraphTab) => ({
    role: "tabpanel",
    id: `${id}-panel-${name}`,
    "aria-labelledby": `${id}-tab-${name}`,
    hidden: tab !== name,
  });

  return (
    <figure ref={ref} data-figur={figure.id} className={`${shell} flex flex-col gap-2.5 sm:p-4`}>
      {figure.title && !board && (
        <figcaption className="text-[0.9375rem] font-medium text-[var(--text-primary)]">
          <MathText text={figure.title} />
        </figcaption>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {!board && (
          <ul className="m-0 flex min-w-0 list-none flex-wrap gap-x-5 gap-y-1 p-0 text-[1.0625rem]">
            {figure.curves.map((c, i) => (
              <li key={c.label} className="flex min-w-0 items-center gap-2">
                <svg aria-hidden="true" width="28" height="6" viewBox="0 0 28 6" className="shrink-0">
                  <path d="M0 3h28" stroke={COLORS[i % COLORS.length]} strokeDasharray={DASHES[i % DASHES.length]} strokeWidth="3" />
                </svg>
                <span className="min-w-0 break-words">
                  <CurveEquation label={c.label} expression={c.expression} />
                </span>
              </li>
            ))}
          </ul>
        )}
        <GraphTabs id={id} tab={tab} onChange={setChosen} />
      </div>

      {/* The drawing stays when another tab shows, so the tutor can point into it. */}
      <div {...panel("graph")}>
        <GraphDrawing
          figure={figure}
          width={width}
          board={board}
          point={point}
          pointed={pointed}
          overlay={overlay}
          onPlotClick={onPlotClick}
        />
        {pointing && figure.curves.length > 0 && (
          <p className="m-0 mt-2 flex items-start gap-2 text-sm text-[var(--text-secondary)]">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" className="shrink-0">
              <circle cx="10" cy="10" r="9" fill="var(--accent)" fillOpacity="0.18" />
              <circle cx="10" cy="10" r="3.5" className="fill-[var(--text-primary)]" />
            </svg>
            {figure.points.length > 0
              ? "Punkter med ring rundt kan du trykke på for å spørre om dem. Kurven også."
              : "Du kan trykke på kurven for å spørre om et sted på den."}
          </p>
        )}
      </div>
      <div {...panel("table")} tabIndex={0}>
        {tab === "table" && <GraphTable figure={figure} />}
      </div>
      <div {...panel("text")} tabIndex={0}>
        {tab === "text" && <GraphDescription figure={figure} more={description} />}
      </div>

      {pointing && <PointList figure={figure} pointed={pointed} point={point} clear={clear} />}
    </figure>
  );
}

/** The graph's points and curves as buttons: the same pointing without the drawing, for a keyboard or a screen reader. */
function PointList({
  figure,
  pointed,
  point,
  clear,
}: {
  figure: Figure;
  pointed: Pointer | null;
  point: (pointer: Pointer) => void;
  clear: () => void;
}) {
  const label = useId();
  const items: { key: string; pointer: Pointer; text: ReactNode }[] = [
    ...figure.points
      .map((p, index) => ({ p, index }))
      .filter(({ p }) => p.x >= figure.x[0] && p.x <= figure.x[1] && p.y >= figure.y[0] && p.y <= figure.y[1])
      .sort((a, b) => a.p.x - b.p.x)
      .map(({ p, index }) => {
        const marked = markedPoint(figure, index);
        return {
          key: `p-${index}`,
          pointer: { kind: "pointer", target: "point", figure: figure.id, ...marked } as const,
          text: capitalized(describePoint(p.label, p.x, p.y, p.open === true, marked.curve)),
        };
      }),
    ...figure.curves.map((c) => ({
      key: `c-${c.label}`,
      pointer: { kind: "pointer", target: "curve", figure: figure.id, label: c.label } as const,
      text: (
        <>
          Kurven <span className="font-math italic">{c.label}</span>
        </>
      ),
    })),
  ];
  if (!items.length) return null;
  const isPointed = (p: Pointer) => {
    if (p.target === "curve") return pointed?.target === "curve" && pointed.figure === p.figure && pointed.label === p.label;
    return (
      p.target === "point" &&
      p.point !== undefined &&
      pointed?.target === "point" &&
      pointed.figure === p.figure &&
      isPointAt(figure, p.point, pointed)
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-[0.9375rem]">
      <span id={label} className="text-[var(--text-secondary)]">
        {figure.points.length > 0 ? "Punkter på grafen:" : "Spør om:"}
      </span>
      <ul aria-labelledby={label} className="contents">
        {items.map((item) => {
          const pressed = isPointed(item.pointer);
          return (
            <li key={item.key}>
              <button
                type="button"
                aria-pressed={pressed}
                onClick={() => (pressed ? clear() : point(item.pointer))}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-3.5 text-[var(--text-primary)] ${
                  pressed
                    ? "border-2 border-[var(--accent)] bg-[var(--accent-light)] font-semibold"
                    : "border border-[var(--border-hover)] bg-[var(--surface)] hover:bg-[var(--surface-secondary)]"
                }`}
              >
                {pressed && (
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7" />
                  </svg>
                )}
                {item.text}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
