/**
 * A graph's curves as the browser draws them: closed functions of x, sampled with the board's own evaluator (expr.ts,
 * never eval), with the graph's parameters at their values; a curve may call another. The server checks with the
 * same code that a curve can be drawn before the step is shown, so the student never sees an empty graph.
 */
import type { GraphObjectView } from "./content";
import { evaluate, parseExpr, VARIABLE } from "./expr";

export type CurveFunctions = Record<string, (v: number) => number>;

export function curveFunctions(objects: readonly GraphObjectView[], params: Readonly<Record<string, number>>): CurveFunctions {
  const fns: CurveFunctions = {};
  const names = new Set([...Object.keys(params), ...objects.filter((o) => o.kind === "kurve").map((o) => o.id)]);
  for (const o of objects) {
    if (o.kind !== "kurve") continue;
    const parsed = parseExpr(o.giac, { names });
    if (!parsed.ok) continue;
    const node = parsed.node;
    fns[o.id] = (v) => evaluate(node, { ...params, [VARIABLE]: v }, fns);
  }
  return fns;
}

/** Whether a curve has something to draw in the window: a few finite values among 61 samples. */
export function drawable(f: ((v: number) => number) | undefined, [a, b]: readonly [number, number]): boolean {
  if (!f) return false;
  let finite = 0;
  for (let i = 0; i <= 60; i++) if (Number.isFinite(f(a + ((b - a) * i) / 60))) finite++;
  return finite >= 3;
}
