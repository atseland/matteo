"use client";

/**
 * The pointing's own layer over the board: the soft ring round what is pointed at, the faint outline under a hovering
 * mouse, the keyboard's 3 px focus ring, what the space bar has marked, the lasso, and spots in a graph. Only drawn:
 * each is also said (the live region, the tree's names). Boxes are read from the drawn board in a frame callback after
 * every change and reflow, so a ring follows its term onto a phone.
 */
import { useEffect, useState, type RefObject } from "react";
import type { GraphView } from "@/lib/board/pointing/graph";
import type { PointTree } from "@/lib/board/pointing/tree";
import { grow, union, type Point, type Rect } from "../geometry";
import { nodeBox } from "./hit";
import { planeOf } from "./plot";

/** A place on the board: a node of the tree, a spot in a graph, or a spot in empty space by its field's box. */
export type Place = { path: string } | { graf: string; x: number; y: number } | { field: string; fx: number; fy: number };

export type Layered = { selected: Place[]; hover: Place | null; focus: Place | null; marked: Place[] };

export type Drawn = { kind: keyof Layered; box?: Rect; dot?: Point };

/** A graph's plot, if its renderer drew one. */
export const plotOf = (stage: Element, field: string) => stage.querySelector(`.lerret svg[data-plot="${field}"]`);

function drawnAt(stage: Element, tree: PointTree, place: Place, kind: keyof Layered): Drawn | null {
  const outer = stage.getBoundingClientRect();
  const origin = { left: outer.left, top: outer.top };
  const dot = (x: number, y: number): Drawn => ({ kind, dot: { x, y } });
  if ("field" in place) {
    const box = nodeBox(stage, tree, place.field, origin);
    return box ? dot(box.x + place.fx * box.w, box.y + place.fy * box.h) : null;
  }
  if ("graf" in place) {
    const graph = tree.view.fields.find((f): f is GraphView => f.id === place.graf && f.kind === "graf");
    const svg = graph && plotOf(stage, graph.id);
    const plane = svg ? planeOf(svg, graph) : null;
    if (plane && Number.isFinite(place.y)) {
      const at = plane.toClient(place);
      return dot(at.x - origin.left, at.y - origin.top);
    }
    const box = nodeBox(stage, tree, place.graf, origin);
    return box ? { kind, box } : null;
  }
  const node = tree.nodes.get(place.path);
  if (!node) return null;
  if (node.kind === "grafobjekt") {
    const graph = tree.view.fields.find((f): f is GraphView => f.id === node.field && f.kind === "graf")!;
    const object = graph.objects[node.col!];
    if (object.kind === "punkt" || object.kind === "hull") return drawnAt(stage, tree, { graf: graph.id, x: object.x, y: object.y }, kind);
  }
  // Something a renderer drew no element of its own for is ringed with what holds it.
  for (let p: string | null = place.path; p; p = tree.nodes.get(p)!.parent) {
    const box = nodeBox(stage, tree, p, origin);
    if (box) return { kind, box };
  }
  return null;
}

export function measureLayer(stage: Element, tree: PointTree, layered: Layered): Drawn[] {
  const of = (places: readonly (Place | null)[], kind: keyof Layered) => places.flatMap((p) => (p ? (drawnAt(stage, tree, p, kind) ?? []) : []));
  return [...of(layered.hover ? [layered.hover] : [], "hover"), ...of(layered.selected, "selected"), ...of(layered.marked, "marked"), ...of([layered.focus], "focus")];
}

/** The box round everything drawn of a kind. */
export const boxRound = (drawn: readonly Drawn[], kind: keyof Layered) =>
  union(drawn.filter((d) => d.kind === kind).map((d) => d.box ?? { x: d.dot!.x - 10, y: d.dot!.y - 10, w: 20, h: 20 }));

export function useLayer(stage: RefObject<HTMLElement | null>, tree: PointTree, layered: Layered): Drawn[] {
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const key = JSON.stringify(layered, (_, v) => (typeof v === "number" && Number.isNaN(v) ? "NaN" : v));
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const places = JSON.parse(key, (_, v) => (v === "NaN" ? NaN : v)) as Layered;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = measureLayer(el, tree, places);
        setDrawn((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      });
    };
    schedule();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(el);
    for (const part of el.querySelectorAll("[data-obj], [data-line]")) observer?.observe(part);
    el.addEventListener("scroll", schedule, true);
    document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      el.removeEventListener("scroll", schedule, true);
    };
  }, [stage, tree, key]);
  return drawn;
}

/** The air round a ring, outside the formula's own box, so it never covers an exponent. */
const AIR: Record<keyof Layered, number> = { hover: 3, selected: 5, marked: 4, focus: 5 };

export function PointLayer({ drawn, lasso }: { drawn: readonly Drawn[]; lasso: Rect | null }) {
  return (
    <svg className="peking-lag" width="100%" height="100%" aria-hidden="true" focusable="false">
      {drawn.map((d, i) => {
        if (d.dot) return <circle key={i} className={`peking-${d.kind}`} data-peking={d.kind} cx={d.dot.x} cy={d.dot.y} r={d.kind === "focus" ? 11 : 9} />;
        const r = grow(d.box!, AIR[d.kind]);
        return <rect key={i} className={`peking-${d.kind}`} data-peking={d.kind} x={r.x} y={r.y} width={r.w} height={r.h} rx={8} />;
      })}
      {lasso && <rect className="peking-lasso" data-peking="lasso" x={lasso.x} y={lasso.y} width={lasso.w} height={lasso.h} rx={6} />}
    </svg>
  );
}
