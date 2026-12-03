/**
 * What a spot in a graph is on: a point or a hole, a curve or a line, an interval on the axis, a shaded region, or
 * just the plane. Distances are measured in screen pixels, so the client passes the scale it drew at and the server a
 * nominal one. Curves are sampled with the board's closed evaluator (expr.ts), never with eval; nothing here is exact,
 * which is why the numbers are given with «≈».
 */
import { objectPath, type FieldView, type GraphObjectView } from "../content";
import { VARIABLE, evaluate, parseExpr } from "../expr";

export type GraphView = Extract<FieldView, { kind: "graf" }>;
export type Spot = { x: number; y: number };
/** Screen pixels per unit along each axis. */
export type PlaneScale = { x: number; y: number };
export type Tolerance = { point: number; curve: number };

/**
 * How near (px) a tap must be: a point or a hole wins within `point` (a 44 px target), otherwise the nearest curve
 * within `curve`. Client and server measure with these on a plot of the same size.
 */
export const TOLERANCE: Tolerance = { point: 22, curve: 24 };

/** The plot measured on when none was seen (the keyboard): about a graph on a phone or beside a column. */
export const NOMINAL_PLOT = { width: 360, height: 240 };

export function scaleOf(graph: Pick<GraphView, "x" | "y">, size: { width: number; height: number } = NOMINAL_PLOT): PlaneScale {
  const span = (r: readonly [number, number]) => Math.abs(r[1] - r[0]) || 1;
  return { x: size.width / span(graph.x), y: size.height / span(graph.y) };
}

/** Where across the window a curve is tried before it counts as one that can be worked out. */
const TRIES = 100;

/**
 * The graph's functions by object id, with its parameters at their stored values. Each curve is read in the scope the
 * tutor wrote it in: the parameters and the curves before it (gg(x) = ff(x) + 1). A curve the closed evaluator can't
 * work out anywhere in the window (a derivative of another curve, say) is left out: see `plottable`.
 */
export function curveFunctions(graph: GraphView): Record<string, (v: number) => number> {
  const params: Record<string, number> = Object.fromEntries(graph.parameters.map((p) => [p.id, p.value]));
  // No prototype: ids come from the board.
  const fns: Record<string, (v: number) => number> = Object.create(null);
  const declared: string[] = [];
  for (const o of graph.objects) {
    if (o.kind !== "kurve") continue;
    const parsed = parseExpr(o.giac, { names: new Set([...Object.keys(params), ...declared]) });
    declared.push(o.id);
    if (!parsed.ok) continue;
    const node = parsed.node;
    // Only what was there before it, so no curve can come to call itself.
    const earlier: Record<string, (v: number) => number> = Object.assign(Object.create(null), fns);
    const f = (v: number) => evaluate(node, { ...params, [VARIABLE]: v }, earlier);
    const [a, b] = graph.x;
    for (let i = 0; i <= TRIES; i++) {
      if (!Number.isFinite(f(a + ((b - a) * i) / TRIES))) continue;
      fns[o.id] = f;
      break;
    }
  }
  return fns;
}

/** Whether a curve can be drawn and measured here; one that can't is only pointed at as a whole. */
export const plottable = (graph: GraphView, id: string) => Object.hasOwn(curveFunctions(graph), id);

export type GraphPick = { path: string; id: string; kind: GraphObjectView["kind"]; distance: number; rank: number };

const segmentDistance = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};

/** The shortest way (px) from a spot to a curve, looking as far to each side as `reach` (a steep curve passes close by
 * to the side long before it does straight above or below). */
function curveDistance(f: (v: number) => number, at: Spot, scale: PlaneScale, reach: number): number {
  let best = Infinity;
  let last: { dx: number; dy: number } | null = null;
  for (let dx = -reach; dx <= reach; dx += 2) {
    const v = f(at.x + dx / scale.x);
    if (!Number.isFinite(v)) {
      last = null;
      continue;
    }
    const dy = (v - at.y) * scale.y;
    // Between two samples a steep curve is a straight stroke; across a jump it isn't joined.
    const joined = last && Math.abs(dy - last.dy) < 4 * reach;
    best = Math.min(best, joined ? segmentDistance(0, 0, last!.dx, last!.dy, dx, dy) : Math.hypot(dx, dy));
    last = { dx, dy };
  }
  return best;
}

/** Points and holes within this many px of the nearest are as near as it: no finger or mouse tells them apart. */
const TIE = 4;

/** Of those: the hole, then a point of its own, then one that glides along a curve (up to a limit's hole, say). */
function precedence(graph: GraphView, id: string): number {
  const o = graph.objects.find((q) => q.id === id);
  return o?.kind === "hull" ? 0 : o?.kind === "punkt" && o.on === undefined ? 1 : 2;
}

/**
 * What lies within reach of a spot, the best first: points and holes, then curves and lines, intervals, regions. Of
 * points and holes as near as each other, the hole comes before a point of its own, and that before a gliding one.
 */
export function picksAt(graph: GraphView, at: Spot, scale: PlaneScale = scaleOf(graph), tolerance: Tolerance = TOLERANCE): GraphPick[] {
  const fns = curveFunctions(graph);
  const px = (x: number) => (x - at.x) * scale.x;
  const py = (y: number) => (y - at.y) * scale.y;
  const out: GraphPick[] = [];
  for (const o of graph.objects) {
    const add = (distance: number, rank: number, within: number) => {
      if (distance <= within) out.push({ path: objectPath(graph.id, o.id), id: o.id, kind: o.kind, distance, rank });
    };
    switch (o.kind) {
      case "punkt":
      case "hull":
        add(Math.hypot(px(o.x), py(o.y)), 0, tolerance.point);
        break;
      case "kurve":
        if (Object.hasOwn(fns, o.id)) add(curveDistance(fns[o.id], at, scale, tolerance.curve), 1, tolerance.curve);
        break;
      case "linje":
      case "tangent": {
        const [x0, y0] = o.through;
        if (o.slope === null) add(Math.abs(px(x0)), 1, tolerance.curve);
        else {
          // The line in screen units through two of its points.
          const a = at.x - 1;
          const b = at.x + 1;
          const dx = px(b) - px(a);
          const dy = py(y0 + o.slope * (b - x0)) - py(y0 + o.slope * (a - x0));
          add(Math.abs(dx * py(y0 + o.slope * (a - x0)) - dy * px(a)) / Math.hypot(dx, dy), 1, tolerance.curve);
        }
        break;
      }
      case "segment":
      case "vektor":
        add(segmentDistance(0, 0, px(o.from[0]), py(o.from[1]), px(o.to[0]), py(o.to[1])), 1, tolerance.curve);
        break;
      case "asymptote":
        if (o.x !== undefined) add(Math.abs(px(o.x)), 1, tolerance.curve);
        else if (o.y !== undefined) add(Math.abs(py(o.y)), 1, tolerance.curve);
        break;
      case "intervall":
        add(segmentDistance(0, 0, px(o.from), py(0), px(o.to), py(0)), 2, tolerance.curve);
        break;
      case "område": {
        const [lo, hi] = [Math.min(o.from, o.to), Math.max(o.from, o.to)];
        if (at.x < lo || at.x > hi || !Object.hasOwn(fns, o.curve)) break;
        const top = fns[o.curve](at.x);
        const base = o.against && Object.hasOwn(fns, o.against) ? fns[o.against](at.x) : 0;
        if (Number.isFinite(top) && Number.isFinite(base) && at.y >= Math.min(top, base) && at.y <= Math.max(top, base)) add(0, 3, 0);
        break;
      }
      default:
        break;
    }
  }
  out.sort((a, b) => a.rank - b.rank || a.distance - b.distance);
  const nearest = out[0];
  if (nearest?.rank !== 0) return out;
  const tied = (p: GraphPick) => p.rank === 0 && p.distance <= nearest.distance + TIE;
  const first = out.filter(tied).sort((a, b) => precedence(graph, a.id) - precedence(graph, b.id) || a.distance - b.distance);
  return [...first, ...out.filter((p) => !tied(p))];
}

/** A hole of a curve at x, within a two-hundredth of the window: its height is never given. */
export function holeNear(graph: GraphView, curve: string, x: number) {
  const reach = Math.abs(graph.x[1] - graph.x[0]) / 200;
  return graph.objects.find((o): o is Extract<GraphObjectView, { kind: "hull" }> => o.kind === "hull" && o.curve === curve && Math.abs(o.x - x) <= reach) ?? null;
}

/** A curve's value and slope at x, numerically; null where undefined, slope null where it has none (a corner). */
export function curveAt(graph: GraphView, id: string, x: number): { y: number; slope: number | null } | null {
  const fns = curveFunctions(graph);
  if (!Object.hasOwn(fns, id)) return null;
  const f = fns[id];
  const y = f(x);
  if (!Number.isFinite(y)) return null;
  const h = (Math.abs(graph.x[1] - graph.x[0]) || 1) * 1e-6;
  const left = (y - f(x - h)) / h;
  const right = (f(x + h) - y) / h;
  const smooth = Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-3 * (1 + Math.abs(left) + Math.abs(right));
  return { y, slope: smooth ? (left + right) / 2 : null };
}

/** A number as a Norwegian textbook writes it, to two decimals (small ones keep two figures). */
export function approx(v: number): string {
  if (!Number.isFinite(v)) return "udefinert";
  const s = v !== 0 && Math.abs(v) < 0.1 ? v.toPrecision(2) : v.toFixed(2);
  const n = Number(s);
  return (Object.is(n, -0) ? "0" : String(n)).replace(".", ",");
}
