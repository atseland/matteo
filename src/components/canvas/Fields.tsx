"use client";

import { Fragment, useId, type ReactNode } from "react";
import type { FieldView } from "@/lib/board/content";
import { numberLinePath } from "@/lib/board/pointing/tree";
import { BoardSentence, BoardTex } from "./BoardTex";
import { useCanvas } from "./context";
import { within, type GraphField } from "./layout";
import { Lines } from "./Lines";
import { Notes } from "./Notes";
import { ReadingReview } from "./ReadingReview";
import { ScrollBox } from "./ScrollBox";
import { numberLine, numberLineWords, type NumberLineField } from "./number-line";

type Of<K extends FieldView["kind"]> = Extract<FieldView, { kind: K }>;

/** A field's frame: a region with a name, which marks can point at as a whole. */
function Frame({ field, title, aside, children }: { field: FieldView; title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  const shown = field.kind === "elevarbeid" || field.kind === "oppgave" || field.kind === "utregning";
  return (
    <section className="lerret-felt" data-obj={field.id} data-kind={field.kind} data-graph={field.kind === "graf" || undefined} aria-labelledby={id}>
      <h3 id={id} className={shown ? "lerret-tittel" : "sr-only"} data-block={shown ? "" : undefined}>
        {field.kind === "elevarbeid" && field.source === "bilde" && <PhotoIcon />}
        {title}
      </h3>
      {aside}
      {children}
      {/* The notes of a field's lines stand under the lines. */}
      <Notes owner={field.id} />
    </section>
  );
}

function PhotoIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="6" width="18" height="14" rx="2.5" />
      <path d="M8.5 6l1.4-2h4.2l1.4 2" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function Task({ field }: { field: Of<"oppgave"> }) {
  const words = useCanvas()
    .highlights.filter((h) => h.word && within(h.target, field.id))
    .map((h) => h.word!);
  return (
    <p className="lerret-oppgave" data-block="">
      <BoardSentence text={field.text} words={words} />
    </p>
  );
}

/** A table of values: CAS values in cells that marks can point at as `<id>.r<row>` and `<id>.r<row>.c<col>`. */
function Table({ field }: { field: Of<"tabell"> }) {
  return (
    <ScrollBox label="Bred tabell, rull sidelengs">
      <table className="lerret-tabell">
        <thead>
          <tr>
            {field.header.map((h, i) => (
              <th key={i} scope="col">
                <BoardTex latex={h} display={false} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {field.rows.map((row, r) => (
            <tr key={r} data-t={`${field.id}.r${r + 1}`}>
              <th scope="row" data-t={`${field.id}.r${r + 1}.c0`}>
                <BoardTex latex={row.x} display={false} />
              </th>
              {row.cells.map((cell, c) => (
                <td key={c} data-t={`${field.id}.r${r + 1}.c${c + 1}`}>
                  <BoardTex latex={cell} display={false} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}

const SIGN_WORDS = { "+": "positiv", "-": "negativ" } as const;
const AT_WORDS = { "0": "null", "×": "ikke definert", "": "" } as const;

/**
 * A sign chart as a maths book draws it: a column per point and per interval between them, a solid line where a row is
 * positive and a dashed one where it is negative, with the sign written over it. It is a table, so it reads as one.
 */
function SignChart({ field }: { field: Of<"fortegnslinje"> }) {
  const columns = Array.from({ length: field.points.length * 2 + 1 }, (_, i) => (i % 2 ? { point: (i - 1) / 2 } : { interval: i / 2 }));
  const interval = (k: number) => (k === 0 ? "før første punkt" : k === field.points.length ? "etter siste punkt" : `mellom punkt ${k} og ${k + 1}`);
  return (
    <ScrollBox label="Bred fortegnslinje, rull sidelengs">
      <table className="lerret-fortegn">
        <thead>
          <tr>
            <th scope="col">
              <BoardTex latex="x" display={false} />
            </th>
            {columns.map((c, i) =>
              "point" in c ? (
                <th key={i} scope="col" className="lerret-punktkol">
                  <BoardTex latex={field.points[c.point!]} display={false} />
                </th>
              ) : (
                <td key={i}>
                  <span className="sr-only">{interval(c.interval)}</span>
                </td>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {field.rows.map((row, r) => (
            <tr key={r} data-t={`${field.id}.r${r + 1}`}>
              <th scope="row">
                <BoardTex latex={row.label} display={false} />
              </th>
              {columns.map((c, i) => {
                if ("point" in c) {
                  const at = row.at[c.point!] ?? "";
                  return (
                    <td key={i} className="lerret-punktkol" data-t={`${field.id}.r${r + 1}.p${c.point! + 1}`}>
                      <span aria-hidden="true">{at}</span>
                      <span className="sr-only">{AT_WORDS[at]}</span>
                    </td>
                  );
                }
                const sign = row.signs[c.interval];
                return (
                  <td key={i} data-t={`${field.id}.r${r + 1}.i${c.interval + 1}`}>
                    {sign && (
                      <>
                        <span className="lerret-fortegnstrek" data-sign={sign} aria-hidden="true">
                          {sign === "+" ? "+" : "−"}
                        </span>
                        <span className="sr-only">{SIGN_WORDS[sign]}</span>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}

function NumberLine({ field }: { field: NumberLineField }) {
  const { marks, stretches } = numberLine(field);
  return (
    <div data-block="">
      <div className="lerret-tallinje" aria-hidden="true">
        <span className="lerret-akse" />
        {stretches.map((s, i) => (
          <span
            key={i}
            data-t={`${field.id}.i${i + 1}`}
            className="lerret-intervall"
            data-from={s.unboundedFrom ? "open" : undefined}
            data-to={s.unboundedTo ? "open" : undefined}
            style={{ left: `${s.from}%`, width: `${s.to - s.from}%` }}
          />
        ))}
        {marks.map((m) => (
          <Fragment key={m.x}>
            <span className="lerret-ende" data-t={numberLinePath(field, m.x) ?? undefined} data-open={m.open || undefined} style={{ left: `${m.at}%` }} />
            <span className="lerret-tall" data-t={numberLinePath(field, m.x) ?? undefined} style={{ left: `${m.at}%` }}>
              <BoardTex latex={m.label} display={false} />
            </span>
          </Fragment>
        ))}
      </div>
      <ul className="sr-only">
        {numberLineWords(field).map((sentence, i) => (
          <li key={i}>
            {sentence.map((part, j) => (part.latex === undefined ? <Fragment key={j}>{part.text}</Fragment> : <BoardTex key={j} latex={part.latex} display={false} />))}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where the graph goes until the player draws it: what it will show, in the curves' own names. */
export function GraphPlaceholder({ field }: { field: GraphField }) {
  const curves = field.objects.filter((o) => o.kind === "kurve");
  return (
    <div className="lerret-graf-plass" data-block="">
      <p>Grafen kommer her.</p>
      {curves.length > 0 && (
        <ul>
          {curves.map((c) => (
            <li key={c.id} data-r={c.slot}>
              <BoardTex latex={c.label} display={false} scroll />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The student's work. Read from a photo and not yet confirmed, it says so; where the student can approve it, the
 * approval stands under the lines (ReadingReview).
 */
function StudentWork({ field }: { field: Of<"elevarbeid"> }) {
  const { reading, gap } = useCanvas();
  const review = reading && reading.field === field.id && field.source === "bilde" && !field.confirmed ? reading : null;
  return (
    <Frame
      field={field}
      title={field.source === "bilde" ? "Fra arket ditt" : "Ditt arbeid"}
      aside={
        !field.confirmed &&
        !review && (
          <p className="lerret-ubekreftet" data-block="">
            Stemmer avlesningen? Den er ikke bekreftet ennå.
          </p>
        )
      }
    >
      <Lines field={field} />
      {review && <ReadingReview state={review} names={gap.names} />}
    </Frame>
  );
}

export function Field({ field, renderGraph }: { field: FieldView; renderGraph?: (field: GraphField) => ReactNode }) {
  switch (field.kind) {
    case "oppgave":
      return (
        <Frame field={field} title="Oppgave">
          <Task field={field} />
        </Frame>
      );
    case "utregning":
      return (
        <Frame field={field} title={field.lines.every((l) => l.role === "regel") ? "Regel" : "Utregning"}>
          <Lines field={field} />
        </Frame>
      );
    case "elevarbeid":
      return <StudentWork field={field} />;
    case "tabell":
      return (
        <Frame field={field} title="Tabell">
          <Table field={field} />
        </Frame>
      );
    case "fortegnslinje":
      return (
        <Frame field={field} title="Fortegnslinje">
          <SignChart field={field} />
        </Frame>
      );
    case "tallinje":
      return (
        <Frame field={field} title="Tallinje">
          <NumberLine field={field} />
        </Frame>
      );
    case "graf":
      return (
        <Frame field={field} title="Graf">
          {renderGraph ? <div data-block="">{renderGraph(field)}</div> : <GraphPlaceholder field={field} />}
        </Frame>
      );
    case "notat":
      return (
        <Frame field={field} title="Notat">
          <p className="lerret-notat" data-block="">
            <BoardSentence text={field.text} />
          </p>
        </Frame>
      );
  }
}
