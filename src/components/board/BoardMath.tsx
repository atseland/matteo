"use client";

import katex from "katex";
import { useMemo } from "react";
import { BOARD_KATEX, BOARD_KATEX_PLAIN } from "@/lib/board";

/**
 * Board LaTeX drawn by KaTeX while React renders. `marked`: the LaTeX carries the tutor's marks (\htmlClass spans
 * that src/lib/board.ts placed), and only then is the marker's class trusted; anything else is drawn with trust off.
 */
export function BoardMath({ latex, className, marked = false }: { latex: string; className?: string; marked?: boolean }) {
  const html = useMemo(() => katex.renderToString(latex, marked ? BOARD_KATEX : BOARD_KATEX_PLAIN), [latex, marked]);
  // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
