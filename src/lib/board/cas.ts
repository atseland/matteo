/**
 * The CAS as the board's checks see it: one Giac expression in, Giac's text out. The library takes it as a parameter
 * so it stays pure and testable; on the server it is `giacCas()` (src/lib/board/server/giac.ts). Giac never runs in
 * the browser (GPL-3).
 *
 * The boundary: a Cas only takes `CasText`, and CasText is only made by `toCas` (expr.ts, which checks every name of a
 * tree against the allowlist) and by the `giac` template below (code's own Giac with CasText and numbers put in). So
 * nothing the model wrote reaches Giac unchecked.
 */

declare const checked: unique symbol;
/** Giac text that has passed the boundary. */
export type CasText = string & { readonly [checked]: true };

export type CasAnswer = { ok: true; output: string } | { ok: false; message: string };
export type Cas = (expr: CasText) => Promise<CasAnswer>;

/** Code's own Giac around checked parts: giac`simplify(${a}-(${b}))`. Numbers must be finite. */
export function giac(strings: TemplateStringsArray, ...parts: (CasText | number)[]): CasText {
  let out = strings[0];
  parts.forEach((part, i) => {
    if (typeof part === "number" && !Number.isFinite(part)) throw new Error("not a finite number");
    out += `${typeof part === "number" ? `(${part})` : part}${strings[i + 1]}`;
  });
  return out as CasText;
}

/** Several checked expressions as one Giac list, so a check needs one call: [a,b,c]. */
export function casList(items: readonly CasText[]): CasText {
  return `[${items.join(",")}]` as CasText;
}

/**
 * A Cas that has at most `max` calls in flight; the rest wait their turn here. Make one per request: one student's
 * checks then never fill the shared Giac queue and turn away another student's.
 */
export function bounded(cas: Cas, max: number): Cas {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (expr) => {
    // A finished call hands its slot straight to the next in line, so a newcomer can't slip in between.
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await cas(expr);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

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
