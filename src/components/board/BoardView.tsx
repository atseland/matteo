"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { COLORS, DASHES, Graph, type Plot } from "@/components/chat/Graph";
import { PointingContext } from "@/components/chat/pointing";
import { layoutLine, lineText, PLOT_SPOT, type Piece } from "@/lib/board";
import { fmtNumber } from "@/lib/graph-data";
import { useTutorName } from "@/lib/client/tutor-name";
import type { Board, BoardLine, Pointer } from "@/lib/ui-types";
import { useGapDraft } from "./BoardContext";
import { CasMath, CurveEquation, MathText } from "@/components/math/Math";
import { BoardMath } from "./BoardMath";
import { boardGraphLabel } from "./labels";

/**
 * Send a question about something on the board right away; `gap` is the student's answer when it comes from the gap
 * of a «din tur» line, so it can be given back if the server turns it down. Null while a question can't be sent.
 */
export type Ask = ((text: string, pointer: Pointer, gap?: string) => void) | null;

/** Marks the popover, so the message input doesn't take focus from it when the student points (ChatInput). */
export const KEEPS_FOCUS = "data-keeps-focus";

/** Quick questions in the popover where the student pointed. */
const QUESTIONS = ["Hva betyr dette?", "Hvorfor blir det sånn?", "Hvordan går jeg videre?"];

const GLOW_MS = 2600;
const POPOVER_WIDTH = 264;

type Popover = { pointer: Pointer; left: number; top: number };

const samePointer = (a: Pointer, b: Pointer) => JSON.stringify(a) === JSON.stringify(b);

/** The pointed-at spot: a numbered dot, as on the student's question. */
function PointDot({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-[var(--on-accent)] ${className}`}
    >
      1
    </span>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

/**
 * The status the tutor gave a line. There is none for an error: the tutor's marker shows where to look.
 * «Riktig» stands only on a line with the check the CAS confirmed, and opens to show that check as it was run: what
 * was verified is that equation, not the drawn line, so a line that doesn't match its check can be seen.
 */
function Status({ line, readOnly = false }: { line: BoardLine; readOnly?: boolean }) {
  const status = line.status;
  if (status === "riktig") {
    if (!line.check) return null;
    return (
      <details className="tavle-sjekk text-sm">
        <summary
          title="Vis hva som ble sjekket med CAS"
          className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-full font-semibold text-[var(--accent)] [&::-webkit-details-marker]:hidden"
        >
          <Check />
          Riktig
          <span className="sr-only">: vis hva som ble sjekket med CAS</span>
        </summary>
        <span className="block text-[var(--text-secondary)]">
          Sjekket med CAS: <CasMath expression={line.check} className="text-[var(--text-primary)]" />
        </span>
      </details>
    );
  }
  // Read only, there is nothing for the student to do on it.
  if (status === "din_tur" && !readOnly)
    return <span className="rounded-lg bg-[var(--accent-light)] px-2.5 py-1 text-sm font-semibold text-[var(--accent-text)]">Din tur</span>;
  return null;
}

/** The gap in a «din tur» line, where the student writes the missing part and sends it to the tutor. */
function Gap({ board, line, onSubmit }: { board: string; line: number; onSubmit: ((value: string) => void) | null }) {
  const [value, setValue] = useGapDraft(board, line);
  const send = () => {
    if (!onSubmit || !value.trim()) return;
    onSubmit(value.trim());
    setValue("");
  };
  return (
    <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          send();
        }}
        placeholder="?"
        aria-label={`Din tur: skriv det som mangler i linje ${line}, og trykk Enter for å sende`}
        autoComplete="off"
        spellCheck={false}
        className="tavle-hull h-12 w-28 rounded-[10px] px-3 text-center text-[16px] text-[var(--text-primary)] sm:w-32"
      />
      {value.trim() && onSubmit && (
        <button
          type="button"
          onClick={send}
          className="min-h-11 rounded-full bg-[var(--accent)] px-3.5 text-sm font-medium text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
        >
          Send
        </button>
      )}
    </span>
  );
}

/**
 * The board as the tutor wrote it: numbered lines in KaTeX with its marks and statuses, and a graph. The student can
 * click a line, a part of a line, or anywhere on the graph to point at it; a small popover offers quick questions.
 */
export function BoardView({
  board,
  zoom,
  pointer,
  flash,
  onPoint,
  onAsk,
  readOnly = false,
}: {
  board: Board;
  zoom: number;
  pointer: Pointer | null;
  /** Lines to light up (from «Vis på tavla»), with a counter so the same lines can be lit again. */
  flash: { lines: number[]; nonce: number } | null;
  /** Point at something on the board; null when pointing isn't possible (no AI account connected). */
  onPoint: ((pointer: Pointer) => void) | null;
  onAsk: Ask;
  /** An old board read under the board v2: shown as it was, with nothing to answer or point at. */
  readOnly?: boolean;
}) {
  const tutor = useTutorName();
  const surface = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // What had focus when the popover opened (a button, or a control in the graph's SVG); focus goes back there.
  const opener = useRef<Focusable | null>(null);
  const lastDown = useRef<{ x: number; y: number; at: number } | null>(null);
  const [popover, setPopover] = useState<Popover | null>(null);
  // The popover belongs to the pointer it was opened for; once that is sent or removed, it is gone.
  const open = popover && pointer && samePointer(popover.pointer, pointer) ? popover : null;
  const openKey = open && onAsk ? `${JSON.stringify(open.pointer)}@${open.left},${open.top}` : null;

  // Focus moves into the popover when it opens, to its first question.
  useEffect(() => {
    if (openKey) dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [openKey]);

  const closePopover = () => {
    setPopover(null);
    const back = opener.current;
    opener.current = null;
    if (back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!flash || !surface.current) return;
    const items = flash.lines
      .map((n) => surface.current?.querySelector<HTMLElement>(`[data-linje="${n}"]`))
      .filter((el): el is HTMLElement => Boolean(el));
    items[0]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    for (const el of items) {
      el.classList.remove("pek-glow");
      void el.getBoundingClientRect();
      el.classList.add("pek-glow");
    }
    const timer = window.setTimeout(() => items.forEach((el) => el.classList.remove("pek-glow")), GLOW_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!open) return;
    const close = (e: globalThis.KeyboardEvent) => e.key === "Escape" && closePopover();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  /** Point, and open the popover where the student clicked (or below the element, from the keyboard). */
  const pointAt = (p: Pointer, element?: Element | null) => {
    if (!onPoint) return;
    onPoint(p);
    if (!popover) opener.current = focusable(document.activeElement);
    const box = surface.current?.getBoundingClientRect();
    if (!box) return;
    const down = lastDown.current && Date.now() - lastDown.current.at < 1500 ? lastDown.current : null;
    const rect = element?.getBoundingClientRect();
    const x = down ? down.x : rect ? rect.left + 16 : box.left + 40;
    const y = down ? down.y : rect ? rect.bottom : box.top + 40;
    const left = Math.max(8, Math.min(x - box.left - 24, box.width - POPOVER_WIDTH - 8));
    setPopover({ pointer: p, left, top: y - box.top + 14 });
  };

  const record = (e: PointerEvent) => {
    lastDown.current = { x: e.clientX, y: e.clientY, at: Date.now() };
  };

  /** The whole line, or one part of it by its place in the line (the server looks the content up from that). */
  const linePointer = (n: number, latex: string, piece?: Piece): Pointer =>
    piece?.kind === "math"
      ? { kind: "pointer", target: "board", board: board.id, line: n, start: piece.start, end: piece.end, latex: piece.source }
      : { kind: "pointer", target: "board", board: board.id, line: n, latex };
  const pointed = pointer && "board" in pointer && pointer.board === board.id ? pointer : null;

  const graphPoint = useMemo(
    () =>
      onPoint
        ? (p: Pointer) => {
            if (p.target !== "point") return;
            const at = document.querySelector(`[data-punkt="${CSS.escape(`${p.figure}:${p.label}`)}"]`);
            const { label, x, y, point, open, curve } = p;
            pointAt({ kind: "pointer", target: "board-graph", board: board.id, label, x, y, point, open, curve }, at);
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pointAt reads refs and the latest props
    [onPoint, board.id]
  );

  const overlay = (plot: Plot) => {
    const band = board.graph?.band;
    const dot = pointed?.target === "board-graph" ? pointed : null;
    return (
      <g pointerEvents="none">
        {band && (
          <g>
            <rect
              x={plot.sx(band.from)}
              y={plot.top}
              width={Math.max(0, plot.sx(band.to) - plot.sx(band.from))}
              height={plot.bottom - plot.top}
              fill="var(--tusj)"
              opacity={0.5}
              // Multiply on paper, screen at night: the curves under the marker stay clear in both.
              style={{ mixBlendMode: "var(--tusj-blend)" as "multiply" }}
            />
            <path
              d={`M${plot.sx(band.from)} ${plot.top}V${plot.bottom}M${plot.sx(band.to)} ${plot.top}V${plot.bottom}`}
              stroke="var(--tusj-edge)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
            {band.label && (
              <g>
                <rect
                  x={(plot.sx(band.from) + plot.sx(band.to)) / 2 - (band.label.length * 7 + 16) / 2}
                  y={plot.top + 2}
                  width={band.label.length * 7 + 16}
                  height={22}
                  rx={6}
                  fill="var(--tusj)"
                  stroke="var(--tusj-edge)"
                  strokeWidth={1.5}
                />
                <text
                  x={(plot.sx(band.from) + plot.sx(band.to)) / 2}
                  y={plot.top + 18}
                  textAnchor="middle"
                  fontSize={13}
                  fontWeight={600}
                  fill="var(--on-tusj)"
                >
                  {band.label}
                </text>
              </g>
            )}
          </g>
        )}
        {dot && (
          <g>
            <circle cx={plot.sx(dot.x)} cy={plot.sy(dot.y)} r={17} fill="none" stroke="var(--accent)" strokeWidth={3} />
            <circle cx={plot.sx(dot.x)} cy={plot.sy(dot.y)} r={13} fill="var(--accent)" stroke="var(--board-bg)" strokeWidth={3} />
            <text x={plot.sx(dot.x)} y={plot.sy(dot.y) + 5} textAnchor="middle" fontSize={14} fontWeight={600} fill="var(--on-accent)">
              1
            </text>
          </g>
        )}
      </g>
    );
  };

  return (
    <div
      ref={surface}
      className="tavle-flate relative flex flex-col gap-4 px-4 py-5 sm:px-7 sm:py-7"
      style={{ ["--tavle-zoom" as string]: zoom }}
      onPointerDownCapture={record}
      onClick={(e: MouseEvent) => {
        // A click on the bare board, away from what is on it, closes the popover.
        if (e.target === e.currentTarget && popover) closePopover();
      }}
    >
      {board.title && (
        <h3 className={`m-0 text-base font-semibold text-[var(--text-primary)] sm:text-lg${board.lines.length ? " pl-14" : ""}`}>
          <MathText text={board.title} />
        </h3>
      )}
      {onPoint && (
        <p className="m-0 -mt-2 text-sm text-[var(--text-secondary)] lg:hidden">Trykk hvor som helst på tavla for å vise hva du ikke forstår.</p>
      )}

      {board.graph && (
        <div className="tavle-graf w-full self-center">
          <ul className="m-0 mb-1 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-[17px]">
            {board.graph.curves.map((c, i) => (
              <li key={c.label} className="flex min-w-0 max-w-full items-center gap-2">
                <svg aria-hidden="true" width="28" height="6" viewBox="0 0 28 6" className="shrink-0">
                  <path d="M0 3h28" stroke={COLORS[i % COLORS.length]} strokeDasharray={DASHES[i % DASHES.length]} strokeWidth="3" />
                </svg>
                <CurveEquation label={c.label} expression={c.expression} />
              </li>
            ))}
          </ul>
          <PointingContext.Provider value={graphPoint}>
            <Graph
              figure={board.graph}
              variant="board"
              description={
                board.graph.band
                  ? `${tutor} har tusjet over området fra x = ${fmtNumber(board.graph.band.from)} til x = ${fmtNumber(board.graph.band.to)}${board.graph.band.label ? `: «${board.graph.band.label}»` : ""}.`
                  : undefined
              }
              overlay={overlay}
              onPlotClick={
                onPoint
                  ? (x, y) => pointAt({ kind: "pointer", target: "board-graph", board: board.id, label: PLOT_SPOT, x, y })
                  : undefined
              }
            />
          </PointingContext.Provider>
        </div>
      )}

      {board.lines.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
          {board.lines.map((line, i) => {
            const n = i + 1;
            const marks = board.marks.filter((m) => m.line === n);
            const pieces = layoutLine(line, marks);
            const wholeMarked = marks.some((m) => m.start === undefined);
            const here = pointed?.target === "board" && pointed.line === n ? pointed : null;
            const pieceHit = Boolean(here && here.start !== undefined && pieces.length > 1);
            const whole = linePointer(n, line.latex);
            return (
              <li
                key={n}
                data-linje={n}
                className={`tavle-linje flex items-center gap-3 rounded-xl${wholeMarked ? " tavle-tusj-linje" : ""}${onPoint ? " cursor-pointer" : ""}`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("button, input, details, .tavle-del")) return;
                  pointAt(whole, e.currentTarget);
                }}
              >
                {readOnly ? (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center text-[15px] text-[var(--text-secondary)]">{n}</span>
                ) : (
                <button
                  type="button"
                  disabled={!onPoint}
                  aria-label={`Pek på linje ${n}`}
                  aria-pressed={Boolean(here && !pieceHit)}
                  onClick={(e) => pointAt(whole, e.currentTarget)}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-[15px] transition-colors ${
                    here && !pieceHit
                      ? "border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--on-accent)] shadow-[0_0_0_3px_var(--board-bg),0_0_0_6px_var(--accent)]"
                      : "border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  }`}
                >
                  {n}
                </button>
                )}
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="tavle-uttrykk inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-1">
                  {pieces.map((piece, j) => {
                    if (piece.kind === "gap") {
                      if (readOnly) return <BoardMath key={j} latex={"\\square"} />;
                      return (
                        <Gap
                          key={j}
                          board={board.id}
                          line={n}
                          onSubmit={onAsk ? (value) => onAsk(`Mitt forslag til linje ${n}: ${value}`, whole, value) : null}
                        />
                      );
                    }
                    if (!piece.pointable || pieces.length === 1 || !onPoint)
                      return <BoardMath key={j} latex={piece.latex} marked={piece.marked} className="max-w-full overflow-x-auto" />;
                    const target = linePointer(n, line.latex, piece);
                    const active = Boolean(pieceHit && here?.start === piece.start && here?.end === piece.end);
                    // A part of the line is a button, so the keyboard can point at it too.
                    return (
                      <button
                        key={j}
                        type="button"
                        aria-pressed={active}
                        className={`tavle-del hit-44 inline-flex items-center gap-1.5 rounded-full text-left${active ? " tavle-del-pekt" : ""}`}
                        onClick={(e) => pointAt(target, e.currentTarget)}
                      >
                        {active && <PointDot />}
                        <span className="sr-only">Pek på denne delen av linje {n}: </span>
                        <BoardMath latex={piece.latex} marked={piece.marked} />
                      </button>
                    );
                  })}
                </span>
                <Status line={line} readOnly={readOnly} />
                {marks.map((m, k) => (
                  <span key={k} className="tavle-merkelapp text-sm font-medium">
                    <MathText text={m.label} />
                  </span>
                ))}
                {line.note && (
                  <span className="text-sm text-[var(--text-secondary)]">
                    <MathText text={line.note} />
                  </span>
                )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {open && onAsk && (
        <div
          ref={dialog}
          role="dialog"
          aria-label="Hva lurer du på her?"
          {...{ [KEEPS_FOCUS]: "" }}
          className="absolute z-20 flex flex-col gap-2 rounded-2xl border border-[var(--border-hover)] bg-[var(--surface-raised)] p-3 text-[15px] leading-snug shadow-[0_8px_24px_rgba(0,0,0,0.16)]"
          style={{ left: open.left, top: open.top, width: POPOVER_WIDTH }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2">
            <span>
              <strong className="font-semibold">Punkt 1</strong> · {describe(open.pointer)}
              <br />
              Hva lurer du på her?
            </span>
            <button
              type="button"
              aria-label="Lukk"
              onClick={closePopover}
              className="hit-44 -mr-1 -mt-1 rounded-full p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          {QUESTIONS.map((q, k) => (
            <button
              key={q}
              type="button"
              data-first={k === 0 || undefined}
              onClick={(e: MouseEvent | KeyboardEvent) => {
                e.stopPropagation();
                closePopover();
                onAsk(q, open.pointer);
              }}
              className="min-h-11 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-left font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)]"
            >
              {q}
            </button>
          ))}
          <p className="m-0 text-sm text-[var(--text-secondary)]">Eller skriv spørsmålet ditt i feltet.</p>
        </div>
      )}
    </div>
  );
}

/** An element that can take focus: HTML, or SVG like the graph's points and plot. */
type Focusable = Element & HTMLOrSVGElement;

/** What had focus, if focus can go back to it: not the page itself, and not something without focus(). */
function focusable(el: Element | null): Focusable | null {
  if (!el || el === document.body || el === document.documentElement) return null;
  return typeof (el as Partial<HTMLOrSVGElement>).focus === "function" ? (el as Focusable) : null;
}

/** What the student pointed at, in a few words for the popover. */
function describe(p: Pointer): ReactNode {
  if (p.target === "board")
    return (
      <>
        linje {p.line}: <BoardMath latex={lineText(p.latex)} className="inline-block max-w-full overflow-x-auto align-middle" />
      </>
    );
  if (p.target === "board-graph") return boardGraphLabel(p.label, p.x, p.y, p.open, p.curve);
  return null;
}
