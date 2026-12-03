"use client";

import katex from "katex";
import type { Pointer } from "@/lib/ui-types";
import { lineText } from "@/lib/board";
import { boardGraphLabel } from "@/components/board/labels";
import { pointLabel } from "./Graph";
import { joinLines } from "./MarkdownRenderer";
import { Ring } from "./Ring";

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
      <>formelen {math(pointer.latex)}</>
    ) : pointer.target === "board" ? (
      <>
        linje {pointer.line}: {math(lineText(pointer.latex))}
      </>
    ) : pointer.target === "board-graph" ? (
      <>{boardGraphLabel(pointer.label, pointer.x, pointer.y, pointer.open, pointer.curve)}</>
    ) : pointer.target === "curve" ? (
      <>
        kurven <span className="font-math italic">{pointer.label}</span> på grafen
      </>
    ) : (
      // In the middle of a sentence a name that is a word is written small: «hull», but «A».
      <>{pointLabel(pointer.label, pointer.x, pointer.y, pointer.open, pointer.curve).replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase())} på grafen</>
    );
  const onBoard = pointer.target === "board" || pointer.target === "board-graph";
  return (
    <div
      className={`mb-2 flex w-fit max-w-full items-center gap-2 rounded-[22px] border-2 border-[var(--accent)] bg-[var(--accent-light)] py-1 pl-3 text-[0.9375rem] font-medium text-[var(--text-primary)] ${
        onClear ? "pr-0.5" : "pr-3.5"
      }`}
    >
      <Ring className="shrink-0" />
      <span className="flex min-w-0 items-baseline gap-1 overflow-hidden whitespace-nowrap">
        <span className="shrink-0">{onBoard ? "Peker på tavla:" : "Peker på"}</span>{" "}
        <span className="min-w-0 overflow-x-auto overflow-y-hidden">{label}</span>
      </span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Fjern pekingen"
          className="flex h-10 w-11 shrink-0 items-center justify-center rounded-full hit-44 hover:bg-[var(--surface)]"
        >
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}
