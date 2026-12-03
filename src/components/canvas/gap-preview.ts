/**
 * What the student writes in a gap, read as the board reads expressions, so the preview shows exactly what would be
 * checked. CAS syntax is fine to type (x^2, sqrt, *), and so is what a keyboard or a phone offers (x², ·, 0,8).
 */
import { parseExpr } from "@/lib/board/expr";
import { printDecorated } from "@/lib/math/cas-latex";

export const GAP_MAX_LENGTH = 200;

const SUPERSCRIPTS: Record<string, string> = { "²": "^2", "³": "^3" };

/** The student's text as the expression that is previewed and sent. */
export function gapExpression(typed: string): string {
  const text = typed.trim().replace(/[²³]/g, (c) => SUPERSCRIPTS[c]);
  // A decimal comma: only when the whole answer is one number, since a comma also separates arguments.
  return /^[-−]?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
}

/** The answer typeset, or null while it can't be read. `names` are the board's role names (u, v′, ytre). */
export function gapPreview(typed: string, names: readonly string[] = []): string | null {
  const parsed = parseExpr(gapExpression(typed), { names: new Set(names.map((n) => n.replace(/'$/, ""))) });
  return parsed.ok ? printDecorated(parsed.node, (_, latex) => latex) : null;
}
