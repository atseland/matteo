/**
 * Graphs for the tutor's `vis_graf` action. The CAS computes the function values; this turns them into curves the
 * browser can draw, broken where the function is undefined, complex or jumps (an asymptote).
 */
import { casEval } from "@/lib/cas/giac";
import { tableXs } from "@/lib/graph-data";
import { MAX_COORDINATE, plottable } from "@/lib/plot";
import type { Figure } from "@/lib/ui-types";

const SAMPLES = 240;
/** Deadline for one CAS call from a graph, the wait in the CAS queue included. */
const TIMEOUT_MS = 6_000;

/**
 * The answer's CAS budget, which graph calculations share with the `cas` tool (see MAX_CAS_CALLS): `take` counts one
 * call and says whether there was room for it.
 */
export type CasBudget = { take: () => boolean; /** A call waiting in the CAS queue leaves it when this aborts. */ signal?: AbortSignal };

class BudgetSpent extends Error {}

/** One CAS call for a graph, counted in the answer's budget. */
async function cas(expression: string, budget?: CasBudget) {
  if (budget && !budget.take()) throw new BudgetSpent();
  return casEval(expression, TIMEOUT_MS, budget?.signal);
}

/** An expression in x: Giac syntax, no assignments or statements, short. Comparisons are for piecewise functions. */
export const EXPRESSION = /^[0-9a-zA-Z+\-*/^().,_ <>=]{1,200}$/;

/**
 * Where a piecewise function (Giac's piecewise or when) changes branch: the numbers its conditions compare x with,
 * e.g. 1 in piecewise(x<1, x+1, x-1). The curve is broken there, so a jump isn't drawn as a vertical line.
 */
export function branchPoints(expression: string): number[] {
  if (!/\b(piecewise|when|ifte)\(/.test(expression)) return [];
  return [...expression.matchAll(/\bx\s*(?:<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
}

/** Parse one value of a Giac list: a real number, or null (undef, infinity, complex). */
export function parseValue(token: string): number | null {
  const t = token.trim();
  if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(t)) return null;
  const value = Number(t);
  return Number.isFinite(value) ? value : null;
}

/**
 * The function's values at evenly spaced x from `from` to `to`, or an error message for the model. Each x is computed
 * from exact fractions and only then rounded to a float: stepping in floats lands beside it (1.9999999999999998 for 2),
 * and the CAS would then give a value where the function is undefined.
 */
export async function sample(expression: string, from: number, to: number, n = SAMPLES, budget?: CasBudget): Promise<(number | null)[] | string> {
  if (!EXPRESSION.test(expression) || /:=|;/.test(expression)) return `«${expression}» kan ikke tegnes: skriv ett uttrykk i x.`;
  const x = `${exactNumber(from)}+k*((${exactNumber(to)})-(${exactNumber(from)}))/${n}`;
  const result = await cas(`evalf(seq(subst(${expression},x=evalf(${x})),k,0,${n}),10)`, budget);
  if (!result.ok) return `CAS kunne ikke regne ut «${expression}»: ${result.message}`;
  const list = result.output.trim().replace(/^\[|\]$/g, "");
  const values = list.split(",").map(parseValue);
  if (values.length !== n + 1) return `«${expression}» ga ikke en verdi for hver x. Er uttrykket en funksjon av x?`;
  return values;
}

/**
 * A number as the exact fraction of its decimals, e.g. 1.23456 as (123456)/10^5, so the CAS computes at that very x
 * and not at a float near it: a hole stays a hole.
 */
export function exactNumber(x: number): string {
  const [mantissa, exponent = "0"] = String(x).split("e");
  const [whole, decimals = ""] = mantissa.split(".");
  const places = decimals.length - Number(exponent);
  const digits = BigInt(whole + decimals).toString();
  return places > 0 ? `(${digits})/10^${places}` : `(${digits})*10^${-places}`;
}

/** The value of `expression` at x, or null. */
export async function valueAt(expression: string, x: number, budget?: CasBudget): Promise<number | null> {
  const result = await cas(`evalf(subst(${expression},x=${exactNumber(x)}),10)`, budget);
  return result.ok ? parseValue(result.output) : null;
}

/** A y-range that shows the curves' shape: the middle of their values, padded, so one huge value doesn't flatten it. */
export function viewRange(values: number[], extra: number[]): [number, number] {
  const all = [...values].sort((a, b) => a - b);
  if (!all.length) return [-5, 5];
  const q = (p: number) => all[Math.min(all.length - 1, Math.max(0, Math.round(p * (all.length - 1))))];
  let lo = Math.min(q(0.03), ...extra);
  let hi = Math.max(q(0.97), ...extra);
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.12;
  return [round(lo - pad), round(hi + pad)];
}

const round = (v: number) => Number(v.toPrecision(4));

/**
 * Split sampled values into drawable segments: break at gaps, outside the view, at jumps across the view, and at
 * `breaks`, where a piecewise function changes branch or the curve has a named hole (a sample exactly there is left out:
 * the function has no value there, or the value at the boundary is the model's to mark as a point).
 */
export function segments(xs: number[], ys: (number | null)[], [lo, hi]: [number, number], breaks: number[] = []): [number, number][][] {
  const out: [number, number][][] = [];
  let current: [number, number][] = [];
  const span = hi - lo;
  const margin = span * 0.5;
  for (let i = 0; i < xs.length; i++) {
    const y = ys[i];
    const prev = i > 0 ? ys[i - 1] : null;
    // Neighbouring samples on opposite sides with most of the view between them: a vertical asymptote, not a steep curve.
    const jump = y !== null && prev !== null && Math.abs(y - prev) > span * 0.8 && Math.sign(y) !== Math.sign(prev);
    const tolerance = ((xs.at(-1) ?? 0) - xs[0]) * 1e-9;
    const atBreak = breaks.some((b) => Math.abs(xs[i] - b) <= tolerance);
    const crossed = i > 0 && breaks.some((b) => xs[i - 1] < b - tolerance && xs[i] > b + tolerance);
    const inView = y !== null && !atBreak && y >= lo - margin && y <= hi + margin;
    if (!inView || jump || crossed) {
      if (current.length > 1) out.push(current);
      current = [];
      if (!inView) continue;
    }
    current.push([round(xs[i]), round(y!)]);
  }
  if (current.length > 1) out.push(current);
  return out;
}

/** Where curve `i` has a named hole: its open points (a point that names no curve lies on the first one). */
function holes(points: NonNullable<GraphRequest["points"]>, labels: string[], i: number): number[] {
  return points.filter((p) => p.open && (p.on ? labels.indexOf(p.on) : 0) === i).map((p) => p.x);
}

export type GraphRequest = {
  functions: { expression: string; label?: string }[];
  x: [number, number];
  y?: [number, number];
  points?: { label: string; x: number; y?: number; on?: string; open?: boolean }[];
  lines?: { label?: string; axis: "x" | "y"; value: number }[];
  title?: string;
};

/** The table is an extra: it gives up sooner than the graph itself. */
const TABLE_TIMEOUT_MS = 4_000;

/**
 * The figure's table of values: each curve at the x values picked by `tableXs`, computed from exact fractions, in one
 * CAS call, counted in the answer's budget. Left out when the budget is spent or the CAS can't give it; the browser
 * then reads a table off the samples.
 */
export async function tableValues(
  expressions: string[],
  xs: number[],
  budget?: CasBudget
): Promise<NonNullable<Figure["table"]> | undefined> {
  if (!xs.length || !expressions.length || budget?.signal?.aborted || (budget && !budget.take())) return undefined;
  const cells = expressions.flatMap((e) => xs.map((x) => `subst(${e},x=${exactNumber(x)})`));
  const result = await casEval(`evalf([${cells.join(",")}],10)`, TABLE_TIMEOUT_MS, budget?.signal);
  if (!result.ok) return undefined;
  const values = result.output.trim().replace(/^\[|\]$/g, "").split(",").map(parseValue);
  if (values.length !== cells.length) return undefined;
  return { x: xs, values: expressions.map((_, i) => values.slice(i * xs.length, (i + 1) * xs.length)) };
}

/** Build the figure, or an error message for the model. */
export async function buildFigure(id: string, req: GraphRequest, budget?: CasBudget): Promise<Figure | string> {
  try {
    return await drawFigure(id, req, budget);
  } catch (error) {
    if (error instanceof BudgetSpent) {
      return "Du har brukt opp CAS-budsjettet for dette svaret (grafene og cas-kallene teller sammen). Svar uten flere grafer.";
    }
    throw error;
  }
}

async function drawFigure(id: string, req: GraphRequest, budget?: CasBudget): Promise<Figure | string> {
  const [from, to] = req.x;
  if (!plottable([from, to])) {
    return `x-intervallet kan ikke tegnes: x_min må være mindre enn x_max, begge mellom −${MAX_COORDINATE} og ${MAX_COORDINATE}, og intervallet ikke for smalt.`;
  }
  if (req.y && !plottable(req.y)) {
    return `y-intervallet kan ikke tegnes: y_min må være mindre enn y_max, begge mellom −${MAX_COORDINATE} og ${MAX_COORDINATE}, og intervallet ikke for smalt.`;
  }
  const xs = Array.from({ length: SAMPLES + 1 }, (_, k) => from + (k * (to - from)) / SAMPLES);
  const labels = req.functions.map((f, i) => f.label || ["f", "g", "h", "p"][i] || `f${i + 1}`);
  const sampled: (number | null)[][] = [];
  for (const f of req.functions) {
    const values = await sample(f.expression, from, to, SAMPLES, budget);
    if (typeof values === "string") return values;
    sampled.push(values);
  }

  const points: Figure["points"] = [];
  for (const p of req.points ?? []) {
    // A hole belongs to one curve (the first, when it names none): the table and the labels need to know which.
    const owner = labels[p.on ? labels.indexOf(p.on) : 0];
    if (p.open && owner === undefined) return `Hullet «${p.label}» sier at det ligger på «${p.on}», men det finnes ingen slik funksjon.`;
    let y = p.y;
    if (y === undefined && p.open) {
      // A hole: the function isn't defined there, so the point is where the curve is heading (its limit).
      const expression = req.functions[p.on ? labels.indexOf(p.on) : 0]?.expression;
      const result = await cas(`evalf(limit(${expression},x,${exactNumber(p.x)}),10)`, budget);
      const v = result.ok ? parseValue(result.output) : null;
      if (v === null) return `Fant ikke grenseverdien i x = ${p.x} for hullet «${p.label}». Oppgi y.`;
      y = v;
    }
    if (y === undefined) {
      const index = p.on ? labels.indexOf(p.on) : 0;
      const fn = req.functions[index];
      if (!fn) return `Punktet «${p.label}» sier at det ligger på «${p.on}», men det finnes ingen slik funksjon.`;
      const v = await valueAt(fn.expression, p.x, budget);
      if (v === null) return `«${labels[index]}» er ikke definert i x = ${p.x}, så punktet «${p.label}» kan ikke tegnes der.`;
      y = v;
    }
    // x is kept as given: the table computes there, and what the student reads is rounded where it is shown.
    points.push({ label: p.label, x: p.x, y: round(y), ...(p.open ? { open: true, on: owner } : {}) });
  }

  const finite = sampled.flat().filter((v): v is number => v !== null);
  const y = req.y ?? viewRange(finite, points.map((p) => p.y));
  if (!plottable(y)) return "Verdiene er for store til å tegnes. Gi y_min og y_max, eller velg et annet x-intervall.";
  const lines = (req.lines ?? []).map((l) => ({ label: l.label ?? "", axis: l.axis, value: l.value }));
  const table = await tableValues(
    req.functions.map((f) => f.expression),
    tableXs({ x: [from, to], points, lines }),
    budget
  );
  return {
    kind: "figure",
    id,
    ...(req.title ? { title: req.title } : {}),
    x: [from, to],
    y,
    curves: req.functions.map((f, i) => ({
      label: labels[i],
      expression: f.expression,
      segments: segments(xs, sampled[i], y, [...branchPoints(f.expression), ...holes(req.points ?? [], labels, i)]),
    })),
    points,
    lines,
    ...(table ? { table } : {}),
  };
}
