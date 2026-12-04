/**
 * What the student types as an answer, read the same way wherever it is typed (the chat input, plain or in maths
 * mode): CAS syntax (x^2, sqrt, *), and what a keyboard or a phone offers (x², 0,8, 2xeˣ written as 2xe^x).
 */
import { CONSTANTS, MATH_FUNCTIONS, NOTATION_COMMANDS, VARIABLE } from "./expr";

const SUPERSCRIPTS: Record<string, string> = { "²": "^2", "³": "^3" };

const FUNCTIONS = [...MATH_FUNCTIONS, ...NOTATION_COMMANDS];
const WORDS = new Set([...FUNCTIONS, ...CONSTANTS]);

/**
 * Letters written side by side as maths (2xe^x, xe^x): a product, one letter each, where Giac would read one name.
 * Only a run in a maths context (after a number or a bracket, or before ^): words in a sentence stay words.
 */
function splitLetters(text: string, names: ReadonlySet<string>): string {
  return text.replace(/[A-Za-z]+/g, (word, at: number) => {
    const before = text[at - 1] ?? "";
    const after = text[at + word.length] ?? "";
    // x(x + 1) is a product: x is the variable, never a function.
    if (word === VARIABLE) return after === "(" ? `${word}*` : word;
    if (word.length === 1 || word.length > 3 || WORDS.has(word) || names.has(word)) return word;
    // sinx is not s·i·n·x: it stays, and reads as nothing.
    if (FUNCTIONS.some((f) => word.startsWith(f))) return word;
    if (!/[\d)]/.test(before) && after !== "^") return word;
    const letters = word.split("").join("*");
    return word.endsWith(VARIABLE) && after === "(" ? `${letters}*` : letters;
  });
}

/** The student's text as the expression that is previewed, sent and checked. `names`: the board's role names. */
export function gapExpression(typed: string, names: ReadonlySet<string> = new Set()): string {
  const text = splitLetters(
    typed
      .trim()
      .replace(/[²³]/g, (c) => SUPERSCRIPTS[c])
      // 2e^x and x^2e^x: a number before e^ is a factor (Giac would read 2e as a number in e-notation).
      .replace(/(\d)e(?=\^)/g, "$1*e"),
    names
  );
  // A decimal comma: only when the whole answer is one number, since a comma also separates arguments.
  return /^[-−]?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
}
