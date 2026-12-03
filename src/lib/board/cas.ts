/**
 * The CAS as the board's checks see it: one Giac expression in, Giac's text out. The library takes it as a parameter
 * so it stays pure and testable; on the server it is `casEval` (src/lib/board/server/giac.ts). Giac never runs in the
 * browser (GPL-3).
 */

export type CasAnswer = { ok: true; output: string } | { ok: false; message: string };
export type Cas = (expr: string) => Promise<CasAnswer>;

/** Giac's list output, «[1,[2,3],x+1]», split at its top-level commas; null when it isn't a list. */
export function parseList(output: string): string[] | null {
  const s = output.trim().replace(/^list/, "");
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(inner.slice(start).trim());
  return parts;
}

/** A Giac number as a float; null for undef, infinity, complex values and anything symbolic. */
export function toFloat(output: string): number | null {
  const s = output.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}
