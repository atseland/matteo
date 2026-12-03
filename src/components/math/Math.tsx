"use client";

import { Fragment, useMemo } from "react";
import { curveEquation, curveName } from "@/lib/graph-data";
import { casToLatex } from "@/lib/math/cas-latex";
import { renderMath } from "@/lib/math/katex";
import { splitMath } from "@/lib/math/math-text";
import { ScrollEdges } from "./ScrollEdges";

/**
 * A formula drawn by KaTeX with the shared configuration (src/lib/math/katex.ts), while React renders. KaTeX escapes
 * the LaTeX it renders; the HTML is markup KaTeX produced, and its MathML is what a screen reader reads. The formula
 * is never wider than its place: a wider one scrolls (so don't put it in a button).
 */
export function InlineMath({ latex, display = false, className }: { latex: string; display?: boolean; className?: string }) {
  const html = useMemo(() => renderMath(latex, { displayMode: display }), [latex, display]);
  return (
    <span className={`matte${display ? " matte-display" : ""}${className ? ` ${className}` : ""}`}>
      <ScrollEdges html={html} label="Bred formel, rull sidelengs" />
    </span>
  );
}

/** Text with `$…$` formulas in it, the formulas typeset and the rest left as it is. */
export function MathText({ text }: { text: string }) {
  const pieces = useMemo(() => splitMath(text), [text]);
  return pieces.map((p, i) =>
    p.kind === "text" ? <Fragment key={i}>{p.text}</Fragment> : <InlineMath key={i} latex={p.latex} display={p.display} />
  );
}

/** What a CAS expression shows when it can't be typeset: the raw text, set apart as code. */
function Raw({ text, className }: { text: string; className?: string }) {
  return <code className={`break-all font-mono text-[0.9em] ${className ?? ""}`}>{text}</code>;
}

/** A Giac expression (a graph's function, the board's check) as a book prints it; the raw text if it can't be read. */
export function CasMath({ expression, className }: { expression: string; className?: string }) {
  const latex = useMemo(() => casToLatex(expression), [expression]);
  return latex === null ? <Raw text={expression} className={className} /> : <InlineMath latex={latex} className={className} />;
}

/** «f(x) = …» for a curve of a graph. */
export function CurveEquation({ label, expression }: { label: string; expression: string }) {
  const latex = useMemo(() => curveEquation(label, expression), [label, expression]);
  if (latex !== null) return <InlineMath latex={latex} />;
  return (
    <>
      <i className="font-math">{curveName(label)}</i> = <CasMath expression={expression} />
    </>
  );
}
