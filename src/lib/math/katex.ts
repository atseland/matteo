/**
 * The one KaTeX configuration every formula the student sees is drawn with: the chat, the board, the pointer chip,
 * graph legends and descriptions. Fractions look like a maths book's: \frac and \tfrac are drawn as \dfrac in running
 * text and display, and keep their usual small size in exponents and indices (e^{\frac{x}{2}}), where a full-size
 * fraction would tower over the line.
 */
import katex, { type KatexOptions } from "katex";

/** \dfrac in display and text style; in a superscript or subscript the ordinary fraction (\genfrac with no style). */
const BOOK_FRACTION = "\\mathchoice{\\dfrac{#1}{#2}}{\\dfrac{#1}{#2}}{\\genfrac{}{}{}{}{#1}{#2}}{\\genfrac{}{}{}{}{#1}{#2}}";

/**
 * A fresh copy each time: KaTeX writes \gdef definitions into the macros object it is given, so a shared object would
 * carry one formula's definitions into the next.
 */
export function katexMacros(): Record<string, string> {
  return { "\\frac": BOOK_FRACTION, "\\tfrac": BOOK_FRACTION };
}

/** Options for one render: never throws on bad LaTeX (it is drawn in red instead), nothing trusted unless asked. */
export function katexOptions(options: KatexOptions = {}): KatexOptions {
  return { throwOnError: false, strict: "ignore", trust: false, ...options, macros: { ...katexMacros(), ...options.macros } };
}

/** LaTeX as KaTeX's HTML (with MathML for screen readers), drawn with the shared options. */
export function renderMath(latex: string, options: KatexOptions = {}): string {
  return katex.renderToString(latex, katexOptions(options));
}
