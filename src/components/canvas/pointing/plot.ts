/**
 * The contract between whoever draws a graph (Canvas's `renderGraph`) and free pointing: the plot is an <svg> that
 * carries `plotAttributes(fieldId, area)`, where `area` is the rectangle of the graph's window (field.x × field.y) in
 * viewBox units. Pointing maps a tap through the SVG's own transform to the plane, so it holds at any size.
 */
import type { GraphView, PlaneScale, Spot } from "@/lib/board/pointing/graph";
import type { Rect } from "../geometry";

export function plotAttributes(field: string, area: Rect) {
  return { "data-plot": field, "data-plot-area": [area.x, area.y, area.w, area.h].join(" ") } as const;
}

/** How a plot's viewBox lies on the screen: screen = offset + scale · viewBox. */
export type ViewMap = { ox: number; oy: number; sx: number; sy: number };

const numbers = (s: string | null) => {
  const v = (s ?? "").trim().split(/[\s,]+/).map(Number);
  return v.length === 4 && v.every(Number.isFinite) ? v : null;
};

function viewMap(svg: Element): ViewMap | null {
  const ctm = (svg as SVGGraphicsElement).getScreenCTM?.();
  if (ctm && !ctm.b && !ctm.c && ctm.a && ctm.d) return { ox: ctm.e, oy: ctm.f, sx: ctm.a, sy: ctm.d };
  // Without a transform to ask for: the viewBox fitted in the element's box, as SVG does by default (xMidYMid meet).
  const box = svg.getBoundingClientRect();
  const view = numbers(svg.getAttribute("viewBox"));
  if (!view || !box.width || !box.height) return null;
  const s = Math.min(box.width / view[2], box.height / view[3]);
  return { ox: box.left + (box.width - view[2] * s) / 2 - view[0] * s, oy: box.top + (box.height - view[3] * s) / 2 - view[1] * s, sx: s, sy: s };
}

export type Plane = {
  /** The scale it is drawn at, for the nearest object. */
  scale: PlaneScale;
  /** The window's rectangle on the screen. */
  area: Rect;
  toPlane: (clientX: number, clientY: number) => Spot;
  toClient: (spot: Spot) => { x: number; y: number };
};

/** The mapping between the screen and the plane of a drawn plot; null when it isn't laid out. */
export function planeOf(svg: Element, graph: Pick<GraphView, "x" | "y">): Plane | null {
  const map = viewMap(svg);
  if (!map) return null;
  const view = numbers(svg.getAttribute("viewBox"));
  const box = svg.getBoundingClientRect();
  const [ax, ay, aw, ah] = numbers(svg.getAttribute("data-plot-area")) ?? view ?? [0, 0, box.width, box.height];
  const area = { x: map.ox + ax * map.sx, y: map.oy + ay * map.sy, w: aw * map.sx, h: ah * map.sy };
  const [x0, x1] = graph.x;
  const [y0, y1] = graph.y;
  if (!(area.w > 0) || !(area.h > 0) || x1 === x0 || y1 === y0) return null;
  const scale = { x: area.w / Math.abs(x1 - x0), y: area.h / Math.abs(y1 - y0) };
  return {
    scale,
    area,
    toPlane: (cx, cy) => ({ x: x0 + ((cx - area.x) / area.w) * (x1 - x0), y: y1 - ((cy - area.y) / area.h) * (y1 - y0) }),
    toClient: (s) => ({ x: area.x + ((s.x - x0) / (x1 - x0)) * area.w, y: area.y + ((y1 - s.y) / (y1 - y0)) * area.h }),
  };
}
