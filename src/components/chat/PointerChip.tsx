"use client";

import katex from "katex";
import type { Pointer } from "@/lib/ui-types";
import { lineText } from "@/lib/board";
import { boardGraphLabel } from "@/components/board/labels";
import { pointLabel } from "./Graph";
import { joinLines } from "./MarkdownRenderer";

/** What the student points at: shown above the input while writing, and on the question once it is sent. */
export function PointerChip({ pointer, onClear }: { pointer: Pointer; onClear?: () => void }) {
  const math = (latex: string) => (
    <span
      className="overflow-x-auto"
      // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
      dangerouslySetInnerHTML={{ __html: katex.renderToString(joinLines(latex), { throwOnError: false, strict: "ignore" }) }}
    />
  );
  const label =
    pointer.target === "formula" ? (
      math(pointer.latex)
    ) : pointer.target === "board" ? (
      <span>
        linje {pointer.line}: {math(lineText(pointer.latex))}
      </span>
    ) : pointer.target === "board-graph" ? (
      <span>{boardGraphLabel(pointer.label, pointer.x)}</span>
    ) : (
      <span>
        {pointLabel(pointer.label, pointer.x, pointer.y)} på grafen
      </span>
    );
  const onBoard = pointer.target === "board" || pointer.target === "board-graph";
  return (
    <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-1.5 text-sm text-[var(--text-secondary)]">
      <span className="shrink-0 text-xs">{onBoard ? "Peker på tavla:" : "Peker på"}</span>
      <span className="min-w-0 text-[var(--text-primary)]">{label}</span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Fjern pekingen"
          className="hit-44 shrink-0 rounded-full p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      )}
    </div>
  );
}
