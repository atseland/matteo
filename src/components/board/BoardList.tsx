"use client";

import { useId } from "react";
import { useTutorName } from "@/lib/client/tutor-name";
import { lineText } from "@/lib/board";
import type { Board, Pointer } from "@/lib/ui-types";
import { useGapDraft } from "./BoardContext";
import { CasMath, CurveEquation, MathText } from "@/components/math/Math";
import { BoardMath } from "./BoardMath";
import type { Ask } from "./BoardView";
import { holeName, markedPoint, sharedHoleCurve } from "@/lib/graph-data";
import { fmt, statusLabel } from "./labels";

const pekButton =
  "min-h-11 shrink-0 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[15px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] disabled:opacity-60";

/** The «din tur» field in the list: a labelled input, sent with Enter or the button. */
function TurnInput({ board, line, onSubmit }: { board: string; line: number; onSubmit: ((value: string) => void) | null }) {
  const id = useId();
  const [value, setValue] = useGapDraft(board, line);
  const send = () => {
    if (!onSubmit || !value.trim()) return;
    onSubmit(value.trim());
    setValue("");
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[15px] font-medium">
        Skriv det som mangler i linje {line}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            send();
          }}
          placeholder="Skriv svaret"
          autoComplete="off"
          spellCheck={false}
          className="h-12 min-w-0 flex-1 rounded-xl border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
        />
        <button type="button" onClick={send} disabled={!onSubmit || !value.trim()} className={pekButton}>
          Send
        </button>
      </div>
    </div>
  );
}

/**
 * The board as a list, for a screen reader and the keyboard: each line in order with its status and the tutor's marks
 * in words, and a «Pek» button that points at it. KaTeX includes MathML, which screen readers read.
 */
export function BoardList({ board, onPoint, onAsk }: { board: Board; onPoint: ((pointer: Pointer) => void) | null; onAsk: Ask }) {
  const tutor = useTutorName();
  const count = board.lines.length;
  const graph = board.graph;
  return (
    <div className="flex flex-col gap-2.5 px-3 py-3 sm:px-5">
      <h3 className="m-0 text-lg font-semibold">Tavla som liste</h3>
      <p className="m-0 text-[15px] text-[var(--text-secondary)]">
        {board.title && (
          <>
            <MathText text={board.title} />.{" "}
          </>
        )}
        {count === 1 ? "Én linje" : `${count} linjer`}, i den rekkefølgen {tutor} skrev dem.
      </p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {board.lines.map((line, i) => {
          const n = i + 1;
          const marks = board.marks.filter((m) => m.line === n);
          const turn = line.status === "din_tur";
          const pointer: Pointer = { kind: "pointer", target: "board", board: board.id, line: n, latex: line.latex };
          return (
            <li
              key={n}
              className={`flex flex-col gap-2 rounded-2xl border p-2 pl-3.5 ${
                turn ? "border-2 border-[var(--accent)] bg-[var(--accent-light)]" : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className={`text-sm ${turn ? "font-semibold text-[var(--accent-hover)]" : "text-[var(--text-secondary)]"}`}>
                    Linje {n}
                    {statusLabel(line) ? ` · ${statusLabel(line)}` : ""}
                  </span>
                  <br />
                  <BoardMath latex={lineText(line.latex)} className="tavle-liste-uttrykk block max-w-full overflow-x-auto" />
                </div>
                <button type="button" aria-label={`Pek på linje ${n}`} disabled={!onPoint} onClick={() => onPoint?.(pointer)} className={pekButton}>
                  Pek
                </button>
              </div>
              {marks.map((m, k) => (
                <p key={k} className="tavle-merkelapp m-0 mr-1.5 text-[15px]">
                  <strong className="font-semibold">
                    {tutor} har tusjet over{" "}
                    {m.start !== undefined ? <BoardMath latex={line.latex.slice(m.start, m.end)} /> : "linjen"}:
                  </strong>{" "}
                  <MathText text={m.label} />
                </p>
              ))}
              {line.status === "riktig" && line.check && (
                <p className="m-0 text-sm text-[var(--text-secondary)]">
                  Sjekket med CAS: <CasMath expression={line.check} className="text-[var(--text-primary)]" />
                </p>
              )}
              {line.note && (
                <p className="m-0 text-sm text-[var(--text-secondary)]">
                  <MathText text={line.note} />
                </p>
              )}
              {turn && (
                <TurnInput
                  board={board.id}
                  line={n}
                  onSubmit={onAsk ? (value) => onAsk(`Mitt forslag til linje ${n}: ${value}`, pointer, value) : null}
                />
              )}
            </li>
          );
        })}
      </ol>
      {graph && (
        <section aria-label="Grafen på tavla" className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="m-0 text-[15px]">
            Grafen til{" "}
            {graph.curves.map((c, i) => (
              <span key={c.label}>
                {i > 0 && " og "}
                <CurveEquation label={c.label} expression={c.expression} />
              </span>
            ))}
            , for x fra {fmt(graph.x[0])} til{" "}
            {fmt(graph.x[1])}.
            {graph.lines.map((l) => ` Stiplet linje ${l.axis} = ${fmt(l.value)}${l.label ? ` (${l.label})` : ""}.`).join("")}
          </p>
          {graph.band && (
            <p className="tavle-merkelapp m-0 mr-1.5 text-[15px]">
              {tutor} har tusjet over området fra x = {fmt(graph.band.from)} til x = {fmt(graph.band.to)}
              {graph.band.label ? `: ${graph.band.label}` : "."}
            </p>
          )}
          {graph.points.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {graph.points.map((p, index) => (
                <li key={index} className="flex items-center justify-between gap-2">
                  <span>{p.open ? holeName(p.x, "Hull", sharedHoleCurve(graph, index)) : `Punkt ${p.label} (${fmt(p.x)}; ${fmt(p.y)})`}</span>
                  <button
                    type="button"
                    aria-label={`Pek på ${p.open ? holeName(p.x, "hull", sharedHoleCurve(graph, index)) : p.label}`}
                    disabled={!onPoint}
                    onClick={() => onPoint?.({ kind: "pointer", target: "board-graph", board: board.id, ...markedPoint(graph, index) })}
                    className={pekButton}
                  >
                    Pek
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
