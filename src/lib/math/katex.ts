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

/** LaTeX as KaTeX's HTML (with MathML for screen readers), drawn with the shared options and book fractions. */
export function renderMath(latex: string, options: KatexOptions = {}): string {
  return katex.renderToString(bookFractions(latex), katexOptions(options));
}
