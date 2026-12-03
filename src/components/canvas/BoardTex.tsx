"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import { ScrollEdges } from "@/components/math/ScrollEdges";
import { numberTokens, texProblem } from "@/lib/board/guard";
import { boardMathOptions, katexOptions, renderMath } from "@/lib/math/katex";
import { splitMath } from "@/lib/math/math-text";

/** What stands where a formula can't be drawn: calm words, never the raw source. */
const UNSHOWN = '<span class="lerret-ulest">(formelen kan ikke vises)</span>';

/**
 * Whether the tutor's own LaTeX keeps to the board's notation: the allowlist of the `tex` guard (no colour, HTML or
 * macros). The guard's other rule, that every number was computed, needs the CAS values and is the server's, so each
 * number in the piece counts as known here.
 */
const allowed = (latex: string) => texProblem(latex, [numberTokens(latex).join(" ")]) === null;

/**
 * Where a formula's LaTeX comes from: `board` is code's, addressed with the board's own \htmlData (the only thing
 * trusted); `code` is code's without it; `tutor` is the tutor's own (a tex line, maths in a sentence).
 */
export type TexSource = "board" | "code" | "tutor";

export function boardHtml(latex: string, display: boolean, from: TexSource): string {
  if (from === "tutor" && !allowed(latex)) return UNSHOWN;
  const options = from === "board" ? boardMathOptions({ throwOnError: true }) : katexOptions({ errorColor: "currentColor", throwOnError: true });
  try {
    return renderMath(display ? `\\displaystyle ${latex}` : latex, options);
  } catch {
    return UNSHOWN;
  }
}

/**
 * A formula on the board, drawn with the shared KaTeX configuration. `scroll` makes a wide formula scroll in its place.
 */
export function BoardTex({ latex, display = true, from = "board", scroll = false }: { latex: string; display?: boolean; from?: TexSource; scroll?: boolean }) {
  const html = useMemo(() => boardHtml(latex, display, from), [latex, display, from]);
  const markup = useMemo(() => ({ __html: html }), [html]);
  if (scroll) return <ScrollEdges html={html} label="Bred formel, rull sidelengs" />;
  // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced (or the fallback above), not model HTML.
  return <span dangerouslySetInnerHTML={markup} />;
}

/** Lights `word`, quoted verbatim, where it stands in a piece of text. */
function lit(text: string, word: string | undefined): ReactNode {
  if (!word) return text;
  const at = text.indexOf(word);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="lerret-ord">{word}</mark>
      {text.slice(at + word.length)}
    </>
  );
}

/** A sentence on the board (the task, a note, a lapp): text as text, `$…$` as maths. */
export function BoardSentence({ text, words = [] }: { text: string; words?: readonly string[] }) {
  const pieces = useMemo(() => splitMath(text), [text]);
  return pieces.map((p, i) =>
    p.kind === "text" ? (
      <Fragment key={i}>{lit(p.text, words.find((w) => p.text.includes(w)))}</Fragment>
    ) : (
      <span key={i} className="lerret-inline">
        <BoardTex latex={p.latex} display={false} from="tutor" />
      </span>
    ),
  );
}
