/**
 * Guards on what the tutor shows that code did not set itself:
 *
 * - `texProblem`: the escape hatch `tex` (the tutor's own LaTeX, for notation the parser doesn't cover: sets, text in
 *   a formula) may not use HTML or macro commands, and may not show a number code hasn't computed («shown ≠
 *   computed»): every number in it must stand in the line's Giac or among the board's CAS values.
 * - `casSyntaxProblem`: button and note text shows maths as LaTeX in $…$, never as CAS syntax (x^2*e^x).
 * - `revealsAnswer`: no button, note or sentence may give away the answer to a gap: the same value by the CAS, or the
 *   answer's decimal value at the precision written. It reads the maths (and the LaTeX with the board's wrappers taken
 *   off), never the string form alone.
 */
import { parseList, toFloat, type Cas } from "./cas";
import { casProblem, casText, freeNames, parseExpr } from "./expr";
import { plainLatex } from "./terms";

/**
 * Commands the tutor's LaTeX may not use: links, images, raw HTML hooks (the board's own \htmlData is set by code
 * only), and macro definitions (a macro could build a command this list doesn't see).
 */
const FORBIDDEN =
  /\\(href|url|includegraphics|html[A-Z]\w*|htmlClass|htmlId|htmlStyle|htmlData|def|gdef|edef|xdef|global|long|let|futurelet|newcommand|renewcommand|providecommand|DeclareMathOperator|csname|endcsname|expandafter|noexpand|char|textcolor|color|colorbox|fcolorbox)(?![a-zA-Z])/;

const NUMBER = /\d+(?:\.\d+)?/g;

/** The numbers a LaTeX string shows: 2{,}5 and 2,5 are 2.5, 250\,000 is 250000. */
export function numbersInTex(tex: string): Set<number> {
  const s = tex
    .replace(/\{,\}/g, ".")
    .replace(/(?<=\d),(?=\d)/g, ".")
    .replace(/(?<=\d)\\[,;: ](?=\d)/g, "")
    .replace(/\\[a-zA-Z]+/g, " ");
  return new Set((s.match(NUMBER) ?? []).map(Number));
}

/** The numbers a Giac string holds; digits in a name (x1, a_2) don't count. */
export function numbersInGiac(giac: string): Set<number> {
  const s = giac.replace(/[A-Za-z_][A-Za-z_0-9]*/g, " ");
  return new Set((s.match(NUMBER) ?? []).map(Number));
}

/**
 * Why a `tex` line can't go on the board, or null. `known` is what code has computed or the tutor wrote as Giac: the
 * line's own `uttrykk`, the board's expressions and CAS results.
 */
export function texProblem(tex: string, known: readonly string[]): string | null {
  const plain = plainLatex(tex);
  if (!plain.trim()) return "tex-linja er tom";
  if (plain.includes("$")) return "tex-linja har $ i seg (skriv LaTeX uten $)";
  if (FORBIDDEN.test(tex)) return "tex-linja bruker en kommando som ikke er lov på tavla";
  const allowed = new Set(known.flatMap((k) => [...numbersInGiac(k)]));
  const stray = [...numbersInTex(plain)].filter((n) => !allowed.has(n));
  if (stray.length) {
    return `tallet ${String(stray[0]).replace(".", ",")} i tex-linja er ikke regnet ut av koden (skriv uttrykket i Giac-syntaks, så regner koden)`;
  }
  return null;
}

/** Why a button or note text can't be shown as it is, or null: maths outside $…$ in CAS syntax. */
export function casSyntaxProblem(text: string): string | null {
  const outside = text.replace(/\$[^$]*\$/g, " ");
  if (/[*^]|\b(sqrt|exp|ln|log|sin|cos|tan)\(/.test(outside)) {
    return `«${text}» har CAS-syntaks; skriv matematikken i $…$ med LaTeX`;
  }
  return null;
}

/** Simple LaTeX as Giac, to compare a piece of shown maths with an answer; null when it uses anything else. */
export function latexToGiac(latex: string): string | null {
  let s = plainLatex(latex)
    .replace(/\\(left|right|displaystyle|,|;|!|:| )/g, " ")
    .replace(/\{,\}/g, ".")
    .replace(/\\(cdot|times)/g, "*")
    .replace(/\\pi(?![a-zA-Z])/g, " pi ")
    .replace(/\\infty(?![a-zA-Z])/g, " infinity ")
    // \ln 5 and \ln x are ln(5) and ln(x); \ln(5) stays.
    .replace(/\\(ln|sin|cos|tan|lg)\s*([A-Za-z0-9.]+|\{[^{}]*\})/g, "$1($2)")
    .replace(/\\(ln|sin|cos|tan|lg)(?![a-zA-Z])/g, "$1");
  // \frac{a}{b} and \sqrt{a}, innermost first.
  for (let guard = 0; guard < 20; guard++) {
    const next = s
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "(($1)/($2))")
      .replace(/\\sqrt\{([^{}]*)\}/g, "sqrt($1)")
      .replace(/\^\{([^{}]*)\}/g, "^($1)");
    if (next === s) break;
    s = next;
  }
  if (/\\/.test(s)) return null;
  // Factors written side by side (x^2 e^x) are a product.
  const out = s
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .trim()
    .replace(/(?<=[A-Za-z0-9.)\]])\s+(?=[A-Za-z0-9.(])/g, "*");
  return out || null;
}

/** The maths pieces of a text: each $…$, and the whole text when it reads as an expression on its own. */
function mathPieces(text: string): string[] {
  const pieces = [...text.matchAll(/\$([^$]+)\$/g)].map((m) => latexToGiac(m[1])).filter((p): p is string => p !== null);
  const bare = text.replace(/[.!?:;]+$/, "").trim();
  if (!text.includes("$") && parseExpr(bare).ok) pieces.push(bare);
  return pieces;
}

/**
 * Whether any of the texts gives away a gap's answer: a piece of maths with the same value as `fasit` (by the CAS),
 * or a number equal to the answer's value at the precision it is written with (0,80 for ln(5)/2; 3,99 for 4 is not;
 * a whole number only when it is the answer).
 * Returns the Norwegian reason, or null.
 */
export async function revealsAnswer(texts: readonly string[], fasit: string, cas: Cas): Promise<string | null> {
  const answer = parseExpr(fasit);
  if (!answer.ok || casProblem(answer.node)) return null;
  const A = casText(answer.node);
  const answerNames = freeNames(answer.node);
  let value: number | null = null;
  if (!answerNames.size) {
    const v = await cas(`evalf(${A},15)`);
    value = v.ok ? toFloat(v.output) : null;
  }
  const candidates: { text: string; giac: string }[] = [];
  for (const text of texts) {
    if (value !== null) {
      const plain = plainLatex(text).replace(/\{,\}/g, ",");
      for (const m of plain.matchAll(/-?\d+(?:[.,]\d+)?/g)) {
        const written = m[0].replace(",", ".");
        const decimals = written.includes(".") ? written.split(".")[1].length : 0;
        // A whole number gives the answer away only when it is the answer; a decimal when it is at its precision.
        const same = decimals ? Number(written) === Number(value.toFixed(decimals)) : Math.abs(Number(written) - value) < 1e-9;
        if (same) return `«${text}» viser svaret (${m[0]})`;
      }
    }
    for (const piece of mathPieces(text)) {
      const parsed = parseExpr(piece);
      if (!parsed.ok || casProblem(parsed.node)) continue;
      // A piece with letters the answer doesn't have can't equal it.
      if (![...freeNames(parsed.node)].every((n) => answerNames.has(n))) continue;
      candidates.push({ text, giac: casText(parsed.node) });
    }
  }
  if (!candidates.length) return null;
  const res = await cas(`[${candidates.map((c) => `simplify((${c.giac})-(${A}))`).join(",")}]`);
  const out = (res.ok && parseList(res.output)) || [];
  const hit = candidates.find((_, i) => out[i] === "0");
  return hit ? `«${hit.text}» viser svaret i luka` : null;
}
