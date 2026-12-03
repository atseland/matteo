"use client";

import { useMemo } from "react";
import { BOARD_KATEX, BOARD_KATEX_PLAIN } from "@/lib/board";
import { renderMath } from "@/lib/math/katex";

/**
 * Board LaTeX drawn by KaTeX while React renders. `marked`: the LaTeX carries the tutor's marks (\htmlClass spans
 * that src/lib/board.ts placed), and only then is the marker's class trusted; anything else is drawn with trust off.
 * Lines are set as a book sets a calculation: in display style, with limits under \lim and full-size sums.
 */
export function BoardMath({ latex, className, marked = false }: { latex: string; className?: string; marked?: boolean }) {
  const html = useMemo(() => renderMath(`\\displaystyle ${latex}`, marked ? BOARD_KATEX : BOARD_KATEX_PLAIN), [latex, marked]);
  // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
