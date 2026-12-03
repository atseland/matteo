/**
 * A spot in a graph: found under a pointer (only within the drawn plot, or on a point at its edge) and rounded, so
 * what is measured here is exactly what the server measures from the numbers sent.
 */
import { picksAt, curveAt, scaleOf, type GraphView } from "@/lib/board/pointing/graph";
import { PLOT_SIZE } from "@/lib/board/pointing/schema";
import type { PointTree } from "@/lib/board/pointing/tree";
import { planeOf } from "./plot";

export type Spot = {
  graf: string;
  x: number;
  y: number;
  /** The object it is on, if any. */
  sti?: string;
  /** The size (px) of the plot it was seen on; none for the keyboard's marker. */
  flate?: { b: number; h: number };
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A coordinate to a hundred-thousandth of its window or finer. */
export function roundIn(v: number, range: readonly [number, number]): number {
  const span = Math.abs(range[1] - range[0]) || 1;
  return Number(v.toFixed(clamp(5 - Math.floor(Math.log10(span)), 0, 12)));
}

const graphs = (tree: PointTree, id: string | null) => tree.view.fields.find((f): f is GraphView => f.kind === "graf" && f.id === id);

/**
 * What a tap or a hovering mouse at a point of the screen is in a graph: a spot, with every object within reach of it
 * (nearest first). Null outside the plot itself — the axes' numbers and the margins are the graph, not a place in it —
 * unless a point or a hole drawn on the plot's edge is within reach.
 */
export function spotAt(stage: Element, tree: PointTree, clientX: number, clientY: number): (Spot & { near: string[] }) | null {
  for (const svg of stage.querySelectorAll(".lerret svg[data-plot]")) {
    const graph = graphs(tree, svg.getAttribute("data-plot"));
    const box = svg.getBoundingClientRect();
    if (!graph || clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) continue;
    const plane = planeOf(svg, graph);
    if (!plane) continue;
    const { area } = plane;
    const flate = { b: clamp(Math.round(area.w), ...PLOT_SIZE.b), h: clamp(Math.round(area.h), ...PLOT_SIZE.h) };
    const scale = scaleOf(graph, { width: flate.b, height: flate.h });
    const window = (v: number, r: readonly [number, number]) => roundIn(clamp(v, Math.min(...r), Math.max(...r)), r);
    const raw = plane.toPlane(clientX, clientY);
    let at: { x: number; y: number };
    if (clientX >= area.x - 0.5 && clientX <= area.x + area.w + 0.5 && clientY >= area.y - 0.5 && clientY <= area.y + area.h + 0.5) {
      at = { x: window(raw.x, graph.x), y: window(raw.y, graph.y) };
    } else {
      const edge = picksAt(graph, raw, scale).find((p) => p.rank === 0);
      const point = edge && graph.objects.find((o) => o.id === edge.id);
      if (!point || (point.kind !== "punkt" && point.kind !== "hull")) continue;
      at = { x: window(point.x, graph.x), y: window(point.y, graph.y) };
    }
    const near = picksAt(graph, at, scale).map((p) => p.path);
    return { graf: graph.id, ...at, flate, ...(near[0] ? { sti: near[0] } : {}), near };
  }
  return null;
}

/** Where a spot's ring is drawn: on the point or curve it is on. */
export function snapped(tree: PointTree, spot: Spot): Spot {
  const graph = graphs(tree, spot.graf);
  const node = spot.sti ? tree.nodes.get(spot.sti) : undefined;
  if (!graph || node?.kind !== "grafobjekt") return spot;
  const o = graph.objects[node.col!];
  if (o.kind === "punkt" || o.kind === "hull") return { ...spot, x: o.x, y: o.y };
  const on = o.kind === "kurve" ? curveAt(graph, o.id, spot.x) : null;
  return on ? { ...spot, y: on.y } : spot;
}
