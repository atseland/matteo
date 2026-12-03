"use client";

import { useId, useMemo } from "react";
import { BoardTex } from "./BoardTex";
import type { Rect } from "./geometry";
import { GAP_MAX_LENGTH, gapExpression, gapPreview } from "./gap-preview";

export type GapProps = {
  /** Where the line stands, for the field's name: «linje 3». */
  line: number;
  /** The box in the formula the input covers, relative to the line; until it is measured the input stands below. */
  box: Rect | null;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  busy: boolean;
  /** The board's role names, which the answer may use. */
  names: readonly string[];
};

/**
 * The gap the student fills: a plain input where □ stands, a preview of the answer typeset below it, and «Svar».
 * What is done with the answer is the caller's (the server checks it with the CAS; nothing here knows the fasit).
 * An answer that can't be read yet is said calmly, never in the error colour.
 */
export function Gap({ line, box, value, onChange, onSubmit, busy, names }: GapProps) {
  const id = useId();
  const typed = value.trim();
  const preview = useMemo(() => (typed ? gapPreview(typed, names) : null), [typed, names]);
  return (
    <form
      className="lerret-luke"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed && !busy) onSubmit(gapExpression(typed));
      }}
    >
      <input
        className="lerret-luke-felt"
        data-placed={box ? "" : undefined}
        data-block=""
        style={box ? { left: box.x, top: box.y + box.h / 2, width: box.w } : undefined}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={GAP_MAX_LENGTH}
        aria-label={`Luka i linje ${line}: skriv det som mangler`}
        aria-describedby={`${id}-lest`}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="send"
        placeholder="?"
      />
      <div className="lerret-luke-under" data-block="">
        <p id={`${id}-lest`} className="lerret-luke-lest" aria-live="polite">
          {!typed ? (
            <span>Skriv det som mangler i luka.</span>
          ) : preview ? (
            <>
              <span>Slik leses det: </span>
              <BoardTex latex={preview} trusted={false} scroll />
            </>
          ) : (
            <span>
              Jeg klarer ikke å lese det ennå. Skriv <kbd>^</kbd> for opphøyd og <kbd>*</kbd> for ganger.
            </span>
          )}
        </p>
        <button type="submit" className="lerret-knapp" disabled={!typed || busy}>
          Svar
        </button>
      </div>
    </form>
  );
}
