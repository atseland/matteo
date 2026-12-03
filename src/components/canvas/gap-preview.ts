/**
 * What the student writes in a gap, read as the board reads expressions, so the preview shows exactly what would be
 * checked. CAS syntax is fine to type (x^2, sqrt, *), and so is what a keyboard or a phone offers (x², ·, 0,8).
 */
import { parseExpr } from "@/lib/board/expr";
import { gapExpression } from "@/lib/board/gap-input";
import { printDecorated } from "@/lib/math/cas-latex";

export { gapExpression };

export const GAP_MAX_LENGTH = 200;

/** The answer typeset, or null while it can't be read. `names` are the board's role names (u, v′, ytre). */
export function gapPreview(typed: string, names: readonly string[] = []): string | null {
  const parsed = parseExpr(gapExpression(typed), { names: new Set(names.map((n) => n.replace(/'$/, ""))) });
  return parsed.ok ? printDecorated(parsed.node, (_, latex) => latex) : null;
}
