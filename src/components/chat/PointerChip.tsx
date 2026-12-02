"use client";

import katex from "katex";
import type { Pointer } from "@/lib/ui-types";

/** What the student points at: shown above the input while writing, and on the question once it is sent. */
export function PointerChip({ pointer, onClear }: { pointer: Pointer; onClear?: () => void }) {
  const label =
    pointer.target === "formula" ? (
      <span
        className="overflow-x-auto"
        // KaTeX escapes the LaTeX it renders; the result is markup KaTeX produced, not model or user HTML.
        dangerouslySetInnerHTML={{ __html: katex.renderToString(pointer.latex, { throwOnError: false }) }}
      />
    ) : (
      <span>
        {pointer.label} ({String(pointer.x).replace(".", ",")}, {String(pointer.y).replace(".", ",")}) på grafen
      </span>
    );
  return (
    <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-1.5 text-sm text-[var(--text-secondary)]">
      <span className="shrink-0 text-xs">Peker på</span>
      <span className="min-w-0 text-[var(--text-primary)]">{label}</span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Fjern pekingen"
          className="shrink-0 rounded-full p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      )}
    </div>
  );
}
