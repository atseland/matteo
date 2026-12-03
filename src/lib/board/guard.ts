/**
 * Guards on what the tutor shows that code did not set itself:
 *
 * - `texProblem`: the escape hatch `tex` (the tutor's own LaTeX, for notation the parser doesn't cover: sets, text in
 *   a formula) may only use an allowlist of commands (no colour, HTML or macros), and may not show a number code
 *   hasn't computed («shown ≠ computed»): every number in it, however written (x², \frac12), must stand in the line's
 *   Giac or among the board's CAS values.
 * - `casSyntaxProblem`: button and note text shows maths as LaTeX in $…$, never as CAS syntax (x^2*e^x).
 * - `revealsAnswer`: no button, note or sentence may give away the answer to a gap: the same value by the CAS, or the
 *   answer's decimal value at the precision written. It reads the maths (and the LaTeX with the board's wrappers taken
 *   off), never the string form alone, and only values shown (a side of a relation, a number on its own): the 4 in
 *   x² − 4 is no answer of 4.
 */
import { casList, giac, parseList, toFloat, type Cas, type CasText } from "./cas";
import { freeNames, parseExpr, toCas, type CasNode } from "./expr";
import { plainLatex } from "./terms";

/**
 * The LaTeX commands the tutor's own `tex` may use: notation for sets, intervals, relations, arrows and text, and the
 * maths a book prints. Nothing else (no colour, no HTML hooks, no macros, no links): KaTeX would draw them.
 */
const TEX_COMMANDS = new Set([
  "mathbb", "mathrm", "text", "setminus", "in", "notin", "cup", "cap", "emptyset", "varnothing", "infty", "langle", "rangle",
  "left", "right", "mid", "vert", "lvert", "rvert", "lbrace", "rbrace", "le", "ge", "leq", "geq", "neq", "ne", "lt", "gt",
  "approx", "Rightarrow", "Leftrightarrow", "implies", "iff", "to", "rightarrow", "cdot", "times", "div", "pm", "mp",
  "frac", "dfrac", "tfrac", "sqrt", "pi", "alpha", "beta", "gamma", "delta", "Delta", "epsilon", "varepsilon", "theta",
  "lambda", "mu", "sigma", "phi", "varphi", "omega", "ldots", "dots", "cdots", "quad", "qquad", "forall", "exists",
  "subset", "subseteq", "lim", "sin", "cos", "tan", "ln", "lg", "log", "exp", "min", "max", "overline", "vec", "hat",
  "bar", "circ", "prime", "square", "displaystyle", "int", "sum", "partial",
]);

/** The commands in a LaTeX string the allowlist doesn't have (escaped symbols like \{ and \, are fine). */
function unknownCommands(tex: string): string[] {
  return [...tex.matchAll(/\\([a-zA-Z]+|.)/g)].map((m) => m[1]).filter((c) => /^[a-zA-Z]+$/.test(c) && !TEX_COMMANDS.has(c));
}

const SUPERSCRIPTS: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-" };
const SUBSCRIPTS: Record<string, string> = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };
const VULGAR: Record<string, string> = { "½": "1}{2", "⅓": "1}{3", "⅔": "2}{3", "¼": "1}{4", "¾": "3}{4", "⅕": "1}{5", "⅛": "1}{8" };

/**
 * Numbers however they are written, as plain LaTeX: x² is x^{2}, ½ is \frac{1}{2}, and \frac12 is \frac{1}{2} (read as
 * written, it would look like the number 12). The guards read this form.
 */
export function normaliseTex(tex: string): string {
  const arg = String.raw`(\{[^{}]*\}|\\[a-zA-Z]+|[A-Za-z0-9])`;
  return tex
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => `^{${[...m].map((c) => SUPERSCRIPTS[c]).join("")}}`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, (m) => `_{${[...m].map((c) => SUBSCRIPTS[c]).join("")}}`)
    .replace(/[½⅓⅔¼¾⅕⅛]/g, (c) => `\\frac{${VULGAR[c]}}`)
    .replace(new RegExp(String.raw`\\([dt]?frac)\s*${arg}\s*${arg}`, "g"), (_, cmd: string, a: string, b: string) => {
      const brace = (x: string) => (x.startsWith("{") ? x : `{${x}}`);
      return `\\${cmd}${brace(a)}${brace(b)}`;
    });
}

const NUMBER = /\d+(?:\.\d+)?/g;

/**
 * The numbers a LaTeX string shows, grouped as KaTeX draws them: digits run on across braces and spaces (1{2} and 1 2
 * are both drawn 12), a script (^, _) and a command's arguments (\frac{1}{2}) are numbers of their own, and 2{,}5,
 * 2,5 and 250\,000 are one number each. Returned as written, so callers can see the decimals.
 */
export function numberTokens(tex: string): string[] {
  const s = normaliseTex(tex)
    .replace(/\{,\}/g, ".")
    .replace(/(?<=\d),(?=\d)/g, ".")
    .replace(/(?<=\d)\\[,;: ](?=\d)/g, "");
  const found: string[] = [];
  let buf = "";
  const flush = () => {
    if (/\d/.test(buf)) found.push(buf.replace(/\.$/, ""));
    buf = "";
  };
  /** A braced (or bracketed) group starting at i: its content and the index after it. */
  const group = (i: number): [string, number] => {
    const open = s[i];
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let j = i;
    do {
      if (s[j] === open) depth++;
      else if (s[j] === close) depth--;
      j++;
    } while (depth > 0 && j < s.length);
    return [s.slice(i + 1, j - 1), j];
  };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (/\d/.test(c) || (c === "." && /\d/.test(buf) && /\d/.test(s[i + 1] ?? ""))) {
      buf += c;
      i++;
    } else if (c === "{" || c === "}" || /\s/.test(c)) {
      i++;
    } else if (c === "^" || c === "_" || c === "\\") {
      flush();
      if (c === "\\") {
        const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
        i += m ? m[0].length : 1;
        if (!m || !/^[a-zA-Z]/.test(m[1])) continue;
      } else i++;
      while (s[i] === " ") i++;
      // A script, or a command's arguments: each a number of its own.
      if (c !== "\\" && s[i] !== "{") {
        if (/\d/.test(s[i] ?? "")) found.push(s[i]);
        i++;
        continue;
      }
      while (s[i] === "{" || (c === "\\" && s[i] === "[")) {
        const [inner, next] = group(i);
        found.push(...numberTokens(inner));
        i = next;
        if (c !== "\\") break;
      }
    } else {
      flush();
      i++;
    }
  }
  flush();
  return found;
}

/** The numbers a LaTeX string shows (numberTokens as numbers). */
export function numbersInTex(tex: string): Set<number> {
  return new Set(numberTokens(tex).map(Number));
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
  const plain = normaliseTex(tex);
  if (!plain.trim()) return "tex-linja er tom";
  if (plain.includes("$")) return "tex-linja har $ i seg (skriv LaTeX uten $)";
  const unknown = unknownCommands(tex);
  if (unknown.length) return `tex-linja bruker en kommando som ikke er lov på tavla (\\${unknown[0]})`;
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
  let s = normaliseTex(plainLatex(latex))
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

/**
 * The maths pieces of a text: each $…$; outside $…$, the whole text and each word that reads as an expression on its
 * own (x², 1/2), so maths can't slip past by being written without $.
 */
function mathPieces(text: string): string[] {
  const pieces = [...text.matchAll(/\$([^$]+)\$/g)].map((m) => latexToGiac(m[1]));
  const outside = text.replace(/\$[^$]*\$/g, " ");
  const bare = outside.replace(/[.!?:;]+$/, "").trim();
  for (const candidate of [bare, ...bare.split(/\s+/)]) {
    const word = candidate.replace(/^[(«"']+|[)»"'.,!?:;]+$/g, "");
    if (word) pieces.push(latexToGiac(word));
  }
  return [...new Set(pieces.filter((p): p is string => p !== null && parseExpr(p).ok))];
}

/** A number in prose that stands on its own: not a part of an expression written without $ (x^2-4, 2x). */
const PROSE_NUMBER = /(?<![\p{L}\d^_*/+\-−(.,])\d+(?:[.,]\d+)?(?![\p{L}\d^_*/+\-−(]|[.,]\d)/gu;

/** The relations a line of maths shows values across (=, ≈, →, <, …). */
const RELATION = /=|\\approx|\\neq|\\ne(?![a-z])|\\le(?:q)?(?![a-z])|\\ge(?:q)?(?![a-z])|\\to(?![a-z])|\\rightarrow|<|>/;

/** The values a piece of LaTeX shows: each side of its relations that is a number alone, as a decimal with a point. */
function shownValues(latex: string): string[] {
  return normaliseTex(plainLatex(latex))
    .split(RELATION)
    .map((side) => side.replace(/\\[,;! ]|\s|\\left|\\right/g, "").replace(/\{,\}/g, ".").replace(/^\{(.*)\}$/, "$1"))
    .filter((side) => /^-?\d+(?:\.\d+)?$/.test(side));
}

/**
 * Whether any of the texts gives away a gap's answer: a piece of maths with the same value as `fasit` (by the CAS),
 * or a number equal to the answer's value at the precision it is written with (0,80 for ln(5)/2; 3,99 for 4 is not;
 * a whole number only when it is the answer).
 * Returns the Norwegian reason, or null.
 */
export async function revealsAnswer(texts: readonly string[], fasit: string, cas: Cas): Promise<string | null> {
  const answer = parseExpr(fasit);
  const A = answer.ok ? toCas(answer.node) : null;
  if (!answer.ok || !A?.ok) return null;
  const answerNames = freeNames(answer.node);
  let value: number | null = null;
  if (!answerNames.size) {
    const v = await cas(giac`evalf(${A.text},15)`);
    value = v.ok ? toFloat(v.output) : null;
  }
  const candidates: { text: string; giac: CasText }[] = [];
  for (const text of texts) {
    if (value !== null) {
      // Values the text shows: in $…$ a side that is a number alone; in the prose around, a number standing on its own
      // (with a decimal comma). A number that is only a part of a larger expression (the 4 in x²−4) shows no value.
      const tokens = [
        ...[...text.matchAll(/\$([^$]+)\$/g)].flatMap((m) => shownValues(m[1])),
        ...[...text.replace(/\$[^$]*\$/g, " ").matchAll(PROSE_NUMBER)].map((m) => m[0].replace(",", ".")),
      ];
      for (const written of tokens) {
        // A whole number gives the answer away only when it is the answer; a decimal when it is at its precision
        // (at most 12 decimals: a float holds no more, and toFixed refuses over 100).
        const decimals = Math.min(written.includes(".") ? written.split(".")[1].length : 0, 12);
        const same = decimals ? Number(Number(written).toFixed(decimals)) === Number(value.toFixed(decimals)) : Math.abs(Number(written) - value) < 1e-9;
        if (same) return `«${text}» viser svaret (${written.replace(".", ",")})`;
      }
    }
    for (const piece of mathPieces(text)) {
      const parsed = parseExpr(piece);
      if (!parsed.ok) continue;
      // An equation or a chain shows each of its sides: x = 1/2 shows 1/2.
      const sides = (n: CasNode): CasNode[] => (n.t === "rel" || n.t === "logic" ? n.xs.flatMap(sides) : [n]);
      for (const side of sides(parsed.node)) {
        const P = toCas(side);
        // A piece with letters the answer doesn't have can't equal it.
        if (!P.ok || ![...freeNames(side)].every((n) => answerNames.has(n))) continue;
        candidates.push({ text, giac: P.text });
      }
    }
  }
  if (!candidates.length) return null;
  const res = await cas(casList(candidates.map((c) => giac`simplify(${c.giac}-(${A.text}))`)));
  const out = (res.ok && parseList(res.output)) || [];
  const hit = candidates.find((_, i) => out[i] === "0");
  return hit ? `«${hit.text}» viser svaret i luka` : null;
}
