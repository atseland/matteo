"use client";

import katex from "katex";
import { useMemo } from "react";
import { BOARD_KATEX } from "@/lib/board";

/** Board LaTeX drawn by KaTeX while React renders. The tutor's marks are \htmlClass spans the server placed. */
export function BoardMath({ latex, className }: { latex: string; className?: string }) {
  const html = useMemo(() => katex.renderToString(latex, BOARD_KATEX), [latex]);
  // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
