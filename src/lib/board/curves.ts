/**
 * A graph's curves as the browser draws them: closed functions of x, sampled with the board's own evaluator (expr.ts,
 * never eval), with the graph's parameters at their values; a curve may call another. The server checks with the
 * same code that a curve can be drawn before the step is shown, so the student never sees an empty graph.
 */
import type { GraphObjectView } from "./content";
import { evaluate, parseExpr, VARIABLE } from "./expr";

export type CurveFunctions = Record<string, (v: number) => number>;

export function curveFunctions(objects: readonly GraphObjectView[], params: Readonly<Record<string, number>>): CurveFunctions {
  // No prototype: ids come from the board.
  const fns: CurveFunctions = Object.create(null);
  const declared: string[] = [];
  for (const o of objects) {
    if (o.kind !== "kurve") continue;
    // In the scope it was written in: the parameters and the curves before it, so none can come to call itself.
    const parsed = parseExpr(o.giac, { names: new Set([...Object.keys(params), ...declared]) });
    declared.push(o.id);
    if (!parsed.ok) continue;
    const node = parsed.node;
    const earlier: CurveFunctions = Object.assign(Object.create(null), fns);
    fns[o.id] = (v) => evaluate(node, { ...params, [VARIABLE]: v }, earlier);
  }
  return fns;
}

/** How many pieces a curve is sampled in, across the graph's x window: by the drawing and by the server's check. */
export const CURVE_SAMPLES = 240;

/** A curve's points across the window, null where it isn't a finite number (the drawing breaks the curve there). */
export function sampleCurve(f: (v: number) => number, [a, b]: readonly [number, number], samples = CURVE_SAMPLES): ([number, number] | null)[] {
  const out: ([number, number] | null)[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = a + ((b - a) * i) / samples;
    const y = f(x);
    out.push(Number.isFinite(y) ? [x, y] : null);
  }
  return out;
}

/** Whether a curve has something to draw in the window: two neighbouring samples the drawing joins with a stroke. */
export function drawable(f: ((v: number) => number) | undefined, x: readonly [number, number]): boolean {
  if (!f) return false;
  const points = sampleCurve(f, x);
  return points.some((p, i) => p !== null && points[i + 1] != null);
}
