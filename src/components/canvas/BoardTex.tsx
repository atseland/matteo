"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import { ScrollEdges } from "@/components/math/ScrollEdges";
import { boardMathOptions, katexOptions, renderMath } from "@/lib/math/katex";
import { splitMath } from "@/lib/math/math-text";

/**
 * A formula on the board, drawn with the shared KaTeX configuration: only the board's own \htmlData is trusted, and
 * LaTeX that can't be read is drawn in the text's colour, never red. `trusted={false}` is for the tutor's own LaTeX
 * (tex lines), which gets no HTML at all. `scroll` makes a wide formula scroll in its place.
 */
export function BoardTex({ latex, display = true, trusted = true, scroll = false }: { latex: string; display?: boolean; trusted?: boolean; scroll?: boolean }) {
  const html = useMemo(
    () => renderMath(display ? `\\displaystyle ${latex}` : latex, trusted ? boardMathOptions() : katexOptions({ errorColor: "currentColor" })),
    [latex, display, trusted],
  );
  const markup = useMemo(() => ({ __html: html }), [html]);
  if (scroll) return <ScrollEdges html={html} label="Bred formel, rull sidelengs" />;
  // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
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
        <BoardTex latex={p.latex} display={false} trusted={false} scroll />
      </span>
    ),
  );
}
