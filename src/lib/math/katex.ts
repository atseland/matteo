/**
 * The one KaTeX configuration every formula the student sees is drawn with: the chat, the board, the pointer chip,
 * graph legends and descriptions. Fractions look like a maths book's: \frac and \tfrac are drawn as \dfrac in running
 * text and display, and keep their usual small size in exponents and indices (e^{\frac{x}{2}}), where a full-size
 * fraction would tower over the line.
 */
import katex, { type KatexOptions } from "katex";

/** The next piece of LaTeX that matters here: a command, an escaped character, a bracket, a script mark or the rest. */
const PIECE = /\\[a-zA-Z]+|\\[\s\S]|[{}[\]^_]|\s+|[^\\{}[\]^_\s]+/g;

/** Commands whose first braced argument is set small, like an exponent. */
const SMALL_ARGUMENT = new Set(["\\overset", "\\underset", "\\stackrel"]);

/**
 * The source with its fractions sized as a book's: \dfrac, except where the text is set small (an exponent, an index, a
 * root's index). Rewriting the source writes each argument once; a macro choosing by style (\mathchoice) writes them
 * four times over, and a few nested fractions then pass KaTeX's expansion limit.
 */
export function bookFractions(latex: string): string {
  // The open brackets, innermost last: what closes each, and whether its content is small.
  const open: { close: "}" | "]"; small: boolean }[] = [];
  let scriptNext = false;
  let rootNext = false;
  return latex.replace(PIECE, (piece) => {
    if (/^\s/.test(piece)) return piece;
    const small = scriptNext || (open.at(-1)?.small ?? false);
    const root = rootNext;
    scriptNext = piece === "^" || piece === "_" || SMALL_ARGUMENT.has(piece);
    rootNext = piece === "\\sqrt";
    if (piece === "{") open.push({ close: "}", small });
    else if (piece === "[" && root) open.push({ close: "]", small: true });
    else if (piece === open.at(-1)?.close) open.pop();
    else if (piece === "\\frac" || piece === "\\tfrac") return small ? "\\frac" : "\\dfrac";
    return piece;
  });
}

/**
 * Options for one render: never throws on bad LaTeX (it is drawn in red instead), nothing trusted unless asked. The
 * macros are a fresh copy each time: KaTeX writes \gdef definitions into the object it is given, so a shared one would
 * carry one formula's definitions into the next.
 */
export function katexOptions(options: KatexOptions = {}): KatexOptions {
  return { throwOnError: false, strict: "ignore", trust: false, ...options, macros: { ...options.macros } };
}

/**
 * What the new board's addressed terms (src/lib/board/) may carry in \htmlData: `t`, the term's path (a line id and
 * one segment per step down: `e.2.h.f1`, a run `e.2.h.f1-2`), and `r`, its role slot (colour role 1–4, `d` for the
 * derivative of one, and the fixed roles). Nothing else is ever trusted.
 */
export const TERM_PATH = /^[a-z0-9.-]{1,64}$/;
export const ROLE_SLOT = /^(?:[1-4]d?|fokus|operasjon|hjelp|luke)$/;

/**
 * KaTeX trust for board formulas: only \htmlData, and only with the attributes above. Any other HTML command, or
 * \htmlData with other attributes, is drawn as an error, never as HTML.
 */
export function trustAddressedTerms(context: { command: string; attributes?: Record<string, string> }): boolean {
  if (context.command !== "\\htmlData" || !context.attributes) return false;
  const entries = Object.entries(context.attributes);
  return (
    entries.length > 0 &&
    entries.length <= 2 &&
    entries.every(([key, value]) => (key === "data-t" && TERM_PATH.test(value)) || (key === "data-r" && ROLE_SLOT.test(value)))
  );
}

/**
 * Options for the board's addressed formulas: trusts only the board's own \htmlData, and draws an error in the text's
 * colour, so nothing on the board is ever red (the student's maths is never marked in red).
 */
export function boardMathOptions(options: KatexOptions = {}): KatexOptions {
  return katexOptions({ errorColor: "currentColor", ...options, trust: trustAddressedTerms });
}

/** LaTeX as KaTeX's HTML (with MathML for screen readers), drawn with the shared options and book fractions. */
export function renderMath(latex: string, options: KatexOptions = {}): string {
  return katex.renderToString(bookFractions(latex), katexOptions(options));
}
