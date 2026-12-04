"use client";

import { useEffect, useMemo, useRef } from "react";
import type { LineView } from "@/lib/board/content";
import { casToLatex } from "@/lib/math/cas-latex";
import { BoardSentence, BoardTex } from "./BoardTex";
import { useCanvas } from "./context";
import { Gap } from "./Gap";
import { filledAlign } from "./gap-preview";
import type { LinesField } from "./layout";
import { Notes } from "./Notes";

/** A line that goes on from a sign («= 2x»): it lines up with the signs above it. */
const STARTS_WITH_SIGN = /^(=|<|>|\\neq(?![a-zA-Z])|\\le(?![a-zA-Z])|\\ge(?![a-zA-Z]))/;

const SIGNS = { "=": "=", "⇒": "\\Rightarrow", "⇔": "\\Leftrightarrow" } as const;

/** The sign that leads a line from the one before: an implication, or «=» before a line that has no sign of its own. */
function leadingSign(line: LineView): string | null {
  if (!line.rel) return null;
  if (line.rel === "=" && (line.align.lhs !== null || STARTS_WITH_SIGN.test(line.align.rest))) return null;
  return SIGNS[line.rel];
}

/** «for x ≠ 2», by the ✓ of a step that holds except there; null when a value can't be typeset (never shown raw). */
export function domainLatex(domain: NonNullable<LineView["domain"]>): string | null {
  const variable = casToLatex(domain.variable);
  const values = domain.excluded.map((v) => casToLatex(v));
  if (variable === null || values.includes(null)) return null;
  return values.map((v) => `${variable} \\neq ${v}`).join("\\text{ og }");
}

function Exception({ domain }: { domain: NonNullable<LineView["domain"]> }) {
  const latex = domainLatex(domain);
  if (latex === null) return <span className="lerret-unntak">med unntak</span>;
  return (
    <span className="lerret-unntak">
      for <BoardTex latex={latex} display={false} from="code" />
    </span>
  );
}

function Check({ line }: { line: LineView }) {
  // Only a step the CAS confirmed gets a ✓; a step that doesn't hold is ringed by a mark, and an undecided one is bare.
  if (line.check !== "ok") return null;
  return (
    <>
      <span className="lerret-hake" title="Sjekket med CAS: stemmer">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7" />
        </svg>
        <span className="sr-only">Sjekket med CAS: stemmer</span>
      </span>
      {line.domain && line.domain.excluded.length > 0 && <Exception domain={line.domain} />}
    </>
  );
}

/** The student's last answer in a gap that didn't hold: beside the gap, in the focus colour (never red), to try again. */
function Attempt({ attempt }: { attempt: NonNullable<LineView["attempt"]> }) {
  return (
    <p className="lerret-forsok" data-block="">
      <span>Svaret ditt: </span>
      <BoardTex latex={attempt.latex} display={false} from="code" />
      <span>{attempt.check === "feil" ? " – holder ikke" : " – kunne ikke sjekkes"}</span>
    </p>
  );
}

/** A line's two sides become one scroller when they don't fit beside each other; otherwise the wrapper isn't there. */
const OVERWIDE = { tabIndex: 0, role: "group", "aria-label": "Bred likning, rull sidelengs" } as const;

function Line({ line, number, gutter }: { line: LineView; number: number; gutter: boolean }) {
  const { gap, wide, overwide, checkUnder } = useCanvas();
  const sign = leadingSign(line);
  const gapId = line.gap && line.gapKey && gap.activate ? line.gap : null;
  // What the student types in the chat input for this gap fills its box as they type.
  const draft = gapId && gap.draft?.key === line.gapKey ? gap.draft : null;
  const filled = useMemo(
    () => (draft?.text.trim() ? filledAlign(line, draft.gap, draft.text, gap.names) : null),
    [draft, line, gap.names]
  );
  const { lhs, rest } = filled ?? line.align;
  // The gap comes into view when the chat input takes it and as the student types: on a phone the keyboard leaves
  // little of the board, and the box is what they are filling.
  const item = useRef<HTMLLIElement>(null);
  const typing = draft ? draft.text : null;
  useEffect(() => {
    if (typing === null) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    item.current?.scrollIntoView?.({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [typing]);
  const continues = STARTS_WITH_SIGN.test(rest);
  // Without a left side or a leading sign, a line starts where the left sides start.
  const full = lhs === null && !continues;
  const from = line.kind === "tex" ? "tutor" : "board";
  const scrolls = overwide.has(line.id);
  // What a gap's box depends on within its line: only a box measured from this is used.
  const measure = JSON.stringify([wide, scrolls, lhs, rest]);
  const measured = Object.hasOwn(gap.boxes, line.id) ? gap.boxes[line.id] : undefined;
  const box = measured?.of === measure ? measured : null;
  const right = (
    <span className="lerret-hoyre lerret-formel" data-full={full || undefined}>
      {/* The empty group gives a leading sign the space a relation has. */}
      <BoardTex latex={continues ? `{}${rest}` : rest} from={from} scroll />
    </span>
  );
  const check = (
    <span className="lerret-sjekk">
      <Check line={line} />
    </span>
  );
  return (
    <li
      ref={item}
      className="lerret-linje"
      data-t={line.id}
      data-line=""
      data-role={line.role}
      data-gap={gapId ?? undefined}
      data-mangler={line.missing ? "" : undefined}
      data-mangler-fylt={line.missing?.filled ? "" : undefined}
      data-placed={gapId && box ? "" : undefined}
      data-filled={filled ? "" : undefined}
      data-active={draft ? "" : undefined}
      data-overwide={scrolls || undefined}
      data-measure={measure}
    >
      {gutter && <span className="lerret-tegn">{sign && <BoardTex latex={sign} from="code" />}</span>}
      <span className="lerret-likning" {...(scrolls ? OVERWIDE : {})}>
        {!full && <span className="lerret-venstre lerret-formel">{lhs !== null && <BoardTex latex={lhs} from={from} />}</span>}
        {/* The ✓ and «for x ≠ 2» stand right after the line's own formula, not after the widest line's; a line that
            scrolls has them under it. The formula stays where it is either way. */}
        <span className="lerret-rad" data-full={full || undefined} data-sjekk-under={checkUnder.has(line.id) || undefined}>
          {right}
          {!scrolls && check}
        </span>
      </span>
      {scrolls && check}
      <div className="lerret-under">
        {line.fordi && (
          <p className="lerret-fordi">
            <BoardSentence text={line.fordi} />
          </p>
        )}
        {/* Code's label for the empty box it drew where something is missing; once the work is solved the box shows
            what was, with a ✓. */}
        {line.missing && (
          <p className="lerret-mangler" data-block="" data-fylt={line.missing.filled ? "" : undefined}>
            {line.missing.label}
            {line.missing.filled && <span className="lerret-mangler-sjekk"> ✓</span>}
          </p>
        )}
        {/* The notes first: what the tutor says about a gap stands by it, above the last answer. */}
        <Notes owner={line.id} />
        {line.attempt && <Attempt attempt={line.attempt} />}
        {gapId && (
          <Gap line={number} box={box} active={Boolean(draft)} filled={Boolean(filled)} onActivate={() => gap.activate?.(gapId, line.gapKey!)} />
        )}
      </div>
    </li>
  );
}

/** A worked calculation or the student's work: lines aligned on their first sign. */
export function Lines({ field }: { field: LinesField }) {
  const gutter = useMemo(() => field.lines.some((l) => leadingSign(l) !== null), [field.lines]);
  return (
    <ol className="lerret-linjer" data-gutter={gutter || undefined}>
      {field.lines.map((line, i) => (
        <Line key={line.id} line={line} number={i + 1} gutter={gutter} />
      ))}
    </ol>
  );
}
