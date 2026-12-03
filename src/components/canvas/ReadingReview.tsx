"use client";

import { useEffect, useId, useMemo, useRef } from "react";
import { parseLine } from "@/lib/board/expr";
import { printDecorated } from "@/lib/math/cas-latex";
import { BoardTex } from "./BoardTex";
import { gapExpression } from "./gap-preview";

/** The longest line and the most lines the server takes (src/lib/board/server/student-work.ts). */
export const READING_LINE_LENGTH = 200;
export const READING_MAX_LINES = 16;

/**
 * The approval of a photo's reading, as the board's owner keeps it: the lines as the student has them now, and what
 * to do with them. The board above shows the lines as code checked them.
 */
export type ReadingReviewState = {
  field: string;
  lines: readonly string[];
  editing: boolean;
  /** Code is checking the lines again (after an edit). */
  checking: boolean;
  /** A message is on its way: nothing can be sent. */
  busy: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onLine: (index: number, text: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onConfirm: () => void;
};

/** A line as typed, typeset the way the board would set it, or null while it can't be read. */
export function readingPreview(typed: string, names: readonly string[] = []): string | null {
  const text = gapExpression(typed);
  if (!text) return null;
  const parsed = parseLine(text, { names: new Set(names.map((n) => n.replace(/'$/, ""))) });
  if (!parsed.ok) return null;
  const latex = printDecorated(parsed.line.node, (_, l) => l);
  if (latex === null) return null;
  return parsed.line.lead ? `${parsed.line.lead === "=" ? "=" : parsed.line.lead} ${latex}` : latex;
}

/**
 * «Stemmer avlesningen?» under the sheet read from the student's photo. The student confirms it as it is, or corrects
 * it: each line in a plain input (CAS syntax is fine: x^2, sqrt, *), with the line typeset under it, a line added or
 * removed; code checks the lines again after every change and the board shows them. Nothing here says a line is
 * wrong: code's ring on the board, in the focus colour, is the only mark.
 */
export function ReadingReview({ state, names }: { state: ReadingReviewState; names: readonly string[] }) {
  const id = useId();
  const list = useRef<HTMLOListElement>(null);
  const focusLine = useRef<number | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(state.editing);

  // Focus follows the change: into the first line when editing starts, to a new line, or to the next after a removal.
  useEffect(() => {
    if (state.editing && !wasEditing.current) focusLine.current = 0;
    if (!state.editing && wasEditing.current) editButton.current?.focus();
    wasEditing.current = state.editing;
    const at = focusLine.current;
    if (at === null || !state.editing) return;
    focusLine.current = null;
    const inputs = list.current?.querySelectorAll("input");
    (inputs?.[Math.min(at, (inputs?.length ?? 1) - 1)] as HTMLInputElement | undefined)?.focus();
  }, [state.editing, state.lines.length]);

  const empty = state.lines.some((l) => !l.trim());
  if (!state.editing) {
    return (
      <div className="lerret-avlesning" data-block="" role="group" aria-labelledby={`${id}-sporsmal`}>
        <p id={`${id}-sporsmal`} className="lerret-avlesning-sporsmal">
          Stemmer avlesningen?
        </p>
        <p className="lerret-avlesning-hjelp">Se over linjene. Jeg forklarer når du har sagt at de stemmer med arket ditt.</p>
        <div className="lerret-avlesning-knapper">
          <button type="button" className="lerret-knapp" disabled={state.busy} onClick={state.onConfirm}>
            Ja, det stemmer
          </button>
          <button ref={editButton} type="button" className="lerret-knapp-ramme" disabled={state.busy} onClick={state.onEdit}>
            Rett avlesningen
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="lerret-avlesning"
      data-block=""
      aria-labelledby={`${id}-tittel`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!state.busy && !empty) state.onConfirm();
      }}
    >
      <p id={`${id}-tittel`} className="lerret-avlesning-sporsmal">
        Rett avlesningen
      </p>
      <p id={`${id}-hjelp`} className="lerret-avlesning-hjelp">
        Skriv linjene slik de står på arket. Du kan skrive <kbd>^</kbd> for opphøyd, <kbd>*</kbd> for ganger og <kbd>sqrt</kbd> for kvadratrot.
      </p>
      <ol ref={list} className="lerret-avlesning-linjer">
        {state.lines.map((line, i) => (
          <ReadingLine
            key={i}
            index={i}
            value={line}
            names={names}
            describedBy={`${id}-hjelp`}
            only={state.lines.length === 1}
            onChange={(text) => state.onLine(i, text)}
            onRemove={() => {
              focusLine.current = i;
              state.onRemove(i);
            }}
          />
        ))}
      </ol>
      <div className="lerret-avlesning-knapper">
        <button
          type="button"
          className="lerret-knapp-ramme"
          disabled={state.lines.length >= READING_MAX_LINES}
          onClick={() => {
            focusLine.current = state.lines.length;
            state.onAdd();
          }}
        >
          Legg til linje
        </button>
      </div>
      <p className="lerret-avlesning-status" role="status" aria-live="polite">
        {state.checking ? "Sjekker linjene …" : empty ? "En linje er tom. Skriv den, eller fjern den." : "Tavla viser linjene slik du har skrevet dem."}
      </p>
      <div className="lerret-avlesning-knapper">
        <button type="submit" className="lerret-knapp" disabled={state.busy || empty}>
          Ja, nå stemmer det
        </button>
        <button type="button" className="lerret-knapp-ramme" disabled={state.busy} onClick={state.onCancel}>
          Avbryt
        </button>
      </div>
    </form>
  );
}

function ReadingLine({
  index,
  value,
  names,
  describedBy,
  only,
  onChange,
  onRemove,
}: {
  index: number;
  value: string;
  names: readonly string[];
  describedBy: string;
  only: boolean;
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const typed = value.trim();
  const preview = useMemo(() => (typed ? readingPreview(typed, names) : null), [typed, names]);
  return (
    <li className="lerret-avlesning-linje">
      <label htmlFor={id} className="lerret-avlesning-nr">
        Linje {index + 1}
      </label>
      <div className="lerret-avlesning-rad">
        <input
          id={id}
          className="lerret-luke-felt lerret-avlesning-felt"
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={READING_LINE_LENGTH}
          aria-describedby={`${describedBy} ${id}-lest`}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
        />
        <button type="button" className="lerret-knapp-ramme" disabled={only} onClick={onRemove} aria-label={`Fjern linje ${index + 1}`}>
          Fjern
        </button>
      </div>
      <p id={`${id}-lest`} className="lerret-luke-lest">
        {!typed ? (
          <span>Linja er tom.</span>
        ) : preview ? (
          <>
            <span>Slik leses det: </span>
            <BoardTex latex={preview} from="code" scroll />
          </>
        ) : (
          <span>Jeg klarer ikke å lese linja ennå.</span>
        )}
      </p>
    </li>
  );
}
