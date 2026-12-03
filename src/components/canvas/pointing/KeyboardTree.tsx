"use client";

/**
 * Pointing without a pointer: the board as a tree (fields → lines → terms), one tab stop with a roving tabindex. It is
 * only seen as the ring the layer draws round the focused thing; a screen reader reads each node's name (names.ts).
 *
 * ← → go to the sibling, ↓ into a term (a row down in a table or sign chart), ↑ out to what holds it (a row up),
 * Home/End to the first or last sibling. Enter points; the space bar marks several first (the keyboard's lasso); Esc
 * steps back. Shift and an arrow points at the empty space on that side of the line. On a graph's curve Enter starts a
 * marker: ← → move it along, ↑ ↓ change curve, Shift ↑ ↓ take it off the curve into the plane, where the arrows move it
 * freely (a graph with no curve starts there). Enter points where it stands.
 *
 * This is also what makes free pointing meet WCAG 2.2: an exponent is far smaller than 24 × 24 px (2.5.8 Target Size),
 * which is allowed because the tree, and the chips that widen a choice, are equivalent ways to the same target.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { approx, curveAt, holeNear, picksAt, plottable, type GraphView } from "@/lib/board/pointing/graph";
import { MAX_TARGETS, type Direction } from "@/lib/board/pointing/schema";
import { chainOf, graphKey, siblingsOf, type PointTree } from "@/lib/board/pointing/tree";
import { objectPath } from "@/lib/board/content";
import { nodeName } from "./names";
import { roundIn, type Spot } from "./spot";

export type KeyboardTreeProps = {
  tree: PointTree;
  /** What is pointed at now. */
  selected: readonly string[];
  /** What the space bar has marked. */
  marked: readonly string[];
  onMarked: (paths: string[]) => void;
  onPoint: (paths: string[]) => void;
  onSpot: (spot: Spot) => void;
  /** The empty space on a side of a node. */
  onBeside: (path: string, direction: Direction) => void;
  /** The node the keyboard stands on (null when it left the tree), for the focus ring. */
  onFocusNode: (path: string | null) => void;
  /** Where the graph marker is, for drawing it. */
  onMarker: (spot: Spot | null) => void;
  /** Closes what is pointed at. */
  onEscape: () => void;
  say: (text: string) => void;
};

export const TREE_HELP =
  "Piltaster til siden går til neste ledd, pil ned går inn, pil opp går ut. Enter peker. Mellomrom merker flere. Shift og en piltast peker på tom plass på den siden. Escape lukker.";

const SIDES: Record<string, Direction> = { ArrowUp: "over", ArrowDown: "under", ArrowLeft: "venstre", ArrowRight: "høyre" };

/** The marker in a graph: on a curve at x, or (no curve) free in the plane. `was` is the graph it was put in. */
type Marker = { graf: string; was: string; x: number } & ({ curve: string } | { curve: null; y: number });

const graphOf = (tree: PointTree, id: string) => tree.view.fields.find((f): f is GraphView => f.id === id && f.kind === "graf");
/** The curves a marker can follow: those whose values can be worked out here. */
const curvesOf = (graph: GraphView) => graph.objects.flatMap((o) => (o.kind === "kurve" && plottable(graph, o.id) ? [o.id] : []));
const clampTo = (v: number, r: readonly [number, number]) => Math.min(Math.max(...r), Math.max(Math.min(...r), v));
const middle = (r: readonly [number, number]) => (r[0] + r[1]) / 2;

/** What the marker on a curve stands on, in words, and the spot it points at (null where the curve isn't in the window). */
export function markerAt(graph: GraphView, curve: string, x: number): { words: string; spot: Spot | null } {
  const hole = holeNear(graph, curve, x);
  if (hole) return { words: `x = ${approx(hole.x)}: et hull i kurven`, spot: { graf: graph.id, x: hole.x, y: hole.y, sti: objectPath(graph.id, hole.id) } };
  const at = curveAt(graph, curve, x);
  if (!at) return { words: `x ≈ ${approx(x)}: ${curve} er ikke definert`, spot: null };
  if (at.y < Math.min(...graph.y) || at.y > Math.max(...graph.y)) return { words: `x ≈ ${approx(x)}: ${curve} er utenfor vinduet`, spot: null };
  return { words: `x ≈ ${approx(x)}: ${curve}(x) ≈ ${approx(at.y)}`, spot: { graf: graph.id, x: roundIn(x, graph.x), y: roundIn(at.y, graph.y), sti: objectPath(graph.id, curve) } };
}

/** The same for a free marker in the plane: what is there, measured on the nominal plot, as the server will. */
export function freeAt(graph: GraphView, x: number, y: number): { words: string; spot: Spot } {
  const at = { x: roundIn(x, graph.x), y: roundIn(y, graph.y) };
  const pick = picksAt(graph, at)[0];
  const what = !pick
    ? "i planet"
    : pick.kind === "punkt"
      ? `ved punktet ${pick.id}`
      : pick.kind === "hull"
        ? `ved hullet ${pick.id}`
        : pick.kind === "kurve"
          ? `på grafen til ${pick.id}`
          : `ved ${pick.id}`;
  return { words: `x = ${approx(at.x)}, y = ${approx(at.y)}: ${what}`, spot: { graf: graph.id, ...at, ...(pick ? { sti: pick.path } : {}) } };
}

/** The node still on the board that `path` was, or was in. */
function present(tree: PointTree, path: string | null): string | null {
  for (let p = path; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : null) if (tree.nodes.has(p)) return p;
  return tree.roots[0] ?? null;
}

export function KeyboardTree({ tree, selected, marked, onMarked, onPoint, onSpot, onBeside, onFocusNode, onMarker, onEscape, say }: KeyboardTreeProps) {
  const help = useId();
  const [at, setAt] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Marker | null>(null);
  // A marker is gone when the graph it was put in has changed under it.
  const marker = placed && graphKey(tree, placed.graf) === placed.was ? placed : null;
  if (placed && !marker) setPlaced(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const moving = useRef(false);
  // What has been walked into stays open, as in any tree: the focused node is never taken out from under the focus.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const active = present(tree, at);
  const open = new Set([...opened, ...(active ? chainOf(tree, active).slice(1) : [])]);

  useEffect(() => {
    if (!moving.current || !active) return;
    moving.current = false;
    // The board scrolls the target into view; the tree itself is not what is looked at.
    items.current.get(active)?.focus({ preventScroll: true });
  }, [active]);

  if (!active) return null;

  const go = (path: string | undefined) => {
    if (!path || path === active) return;
    moving.current = true;
    setOpened(new Set([...open, ...chainOf(tree, path).slice(1)]));
    setAt(path);
  };

  const drop = () => {
    setPlaced(null);
    onMarker(null);
  };

  const onCurve = (graph: GraphView, curve: string, x: number, lead = "") => {
    const found = markerAt(graph, curve, x);
    setPlaced({ graf: graph.id, was: graphKey(tree, graph.id)!, curve, x });
    onMarker(found.spot ?? { graf: graph.id, x, y: NaN });
    say(`${lead}${found.words}`);
  };

  const free = (graph: GraphView, x: number, y: number, lead = "") => {
    const to = { x: clampTo(x, graph.x), y: clampTo(y, graph.y) };
    const found = freeAt(graph, to.x, to.y);
    setPlaced({ graf: graph.id, was: graphKey(tree, graph.id)!, curve: null, ...to });
    onMarker(found.spot);
    say(`${lead}${found.words}`);
  };

  /** Moves the marker; true when the key was one of its own. */
  const markerKey = (key: string, shift: boolean): boolean => {
    const graph = marker && graphOf(tree, marker.graf);
    if (!marker || !graph) return false;
    const [lo, hi] = [Math.min(...graph.x), Math.max(...graph.x)];
    const across = (hi - lo) / 40;
    const up = Math.abs(graph.y[1] - graph.y[0]) / 40;
    const vertical = key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0;
    const sideways = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    if (key === "Escape") {
      drop();
      say("Markøren er borte.");
    } else if (key === "Enter" || key === " ") {
      const { spot, words } = marker.curve === null ? freeAt(graph, marker.x, marker.y) : markerAt(graph, marker.curve, marker.x);
      if (!spot) say(words);
      else {
        drop();
        onSpot(spot);
      }
    } else if (marker.curve === null) {
      const far = shift ? 5 : 1;
      if (vertical) free(graph, marker.x, marker.y + vertical * up * far);
      else if (sideways) free(graph, marker.x + sideways * across * far, marker.y);
      else if (key === "PageUp" || key === "PageDown") free(graph, marker.x, marker.y + (key === "PageUp" ? 5 : -5) * up);
      else if (key === "Home" || key === "End") free(graph, key === "Home" ? lo : hi, marker.y);
      else return false;
    } else if (vertical && shift) {
      const from = holeNear(graph, marker.curve, marker.x)?.y ?? curveAt(graph, marker.curve, marker.x)?.y ?? middle(graph.y);
      free(graph, marker.x, from + vertical * up * 5);
    } else if (vertical) {
      const curves = curvesOf(graph);
      const next = curves[(curves.indexOf(marker.curve) + (key === "ArrowDown" ? 1 : curves.length - 1)) % curves.length];
      onCurve(graph, next, marker.x, `Grafen til ${next}. `);
    } else {
      const far = shift ? 5 : 1;
      const to = sideways
        ? marker.x + sideways * across * far
        : key === "PageDown"
          ? marker.x - 5 * across
          : key === "PageUp"
            ? marker.x + 5 * across
            : key === "Home"
              ? lo
              : key === "End"
                ? hi
                : null;
      if (to === null) return false;
      onCurve(graph, marker.curve, clampTo(to, graph.x));
    }
    return true;
  };

  /** Enter: the marked ones, a marker in a graph, or the node itself. */
  const enter = () => {
    if (marked.length) {
      onPoint([...marked]);
      onMarked([]);
      return;
    }
    const node = tree.nodes.get(active)!;
    const graph = graphOf(tree, node.field);
    if (graph) {
      const curves = curvesOf(graph);
      const object = node.kind === "grafobjekt" ? graph.objects[node.col!] : undefined;
      const curve = object?.kind === "kurve" && curves.includes(object.id) ? object.id : node.kind === "felt" ? curves[0] : undefined;
      if (curve) {
        onCurve(graph, curve, middle(graph.x), `Markør på grafen til ${curve}. Pil til venstre og høyre flytter, Shift og pil opp eller ned går ut i planet, Enter peker, Escape går tilbake. `);
        return;
      }
      if (node.kind === "felt") {
        free(graph, middle(graph.x), middle(graph.y), "Fri markør i grafen. Piltastene flytter, Shift flytter lenger, Enter peker, Escape går tilbake. ");
        return;
      }
    }
    onPoint([active]);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (markerKey(e.key, e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.shiftKey && Object.hasOwn(SIDES, e.key)) {
      e.preventDefault();
      e.stopPropagation();
      onBeside(active, SIDES[e.key]);
      return;
    }
    const node = tree.nodes.get(active)!;
    const siblings = siblingsOf(tree, active);
    const i = siblings.indexOf(active);
    // In a table or a sign chart, up and down go between the rows of a column.
    const cell = node.kind === "celle" || node.kind === "fortegn";
    const row = (step: number) => {
      const rows = siblingsOf(tree, node.parent!);
      const next = rows[rows.indexOf(node.parent!) + step];
      return next ? tree.nodes.get(next)!.children[node.col!] : undefined;
    };
    switch (e.key) {
      case "ArrowRight":
        go(siblings[i + 1]);
        break;
      case "ArrowLeft":
        go(siblings[i - 1]);
        break;
      case "ArrowDown":
        go(cell ? row(1) : node.children[0]);
        break;
      case "ArrowUp":
        go(cell ? (row(-1) ?? node.parent!) : (node.parent ?? undefined));
        break;
      case "Home":
        go(siblings[0]);
        break;
      case "End":
        go(siblings[siblings.length - 1]);
        break;
      case "Enter":
        enter();
        break;
      case " ": {
        if (node.kind === "felt") break;
        const has = marked.includes(active);
        if (!has && marked.length >= MAX_TARGETS) {
          say(`Du kan merke høyst ${MAX_TARGETS}.`);
          break;
        }
        const next = has ? marked.filter((p) => p !== active) : [...marked, active];
        onMarked(next);
        say(`${has ? "Ikke merket" : "Merket"}. ${next.length ? `${next.length} merket, Enter peker på dem.` : ""}`);
        break;
      }
      case "Escape":
        if (marked.length) {
          onMarked([]);
          say("Merkingen er borte.");
        } else if (selected.length) onEscape();
        else return;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const render = (path: string, level: number, index: number, size: number): ReactNode => {
    const node = tree.nodes.get(path)!;
    const expanded = open.has(path);
    return (
      <div
        key={path}
        ref={(el) => {
          if (el) items.current.set(path, el);
          else items.current.delete(path);
        }}
        role="treeitem"
        data-node={path}
        tabIndex={path === active ? 0 : -1}
        aria-label={nodeName(tree, path)}
        aria-level={level}
        aria-posinset={index + 1}
        aria-setsize={size}
        aria-expanded={node.children.length ? expanded : undefined}
        aria-selected={marked.includes(path) || selected.includes(path)}
        onFocus={(e) => {
          if (e.target !== e.currentTarget) return;
          if (path !== active) setAt(path);
          onFocusNode(path);
        }}
        // A touch screen reader activates a node with a click.
        onClick={(e) => {
          e.stopPropagation();
          onPoint([path]);
        }}
      >
        {expanded && <div role="group">{node.children.map((c, i) => render(c, level + 1, i, node.children.length))}</div>}
      </div>
    );
  };

  return (
    <>
      <p id={help} className="sr-only">
        {TREE_HELP}
      </p>
      <div
        className="sr-only"
        role="tree"
        aria-label="Pek på tavla med tastaturet"
        aria-describedby={help}
        aria-orientation="horizontal"
        aria-multiselectable="true"
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          drop();
          onFocusNode(null);
        }}
      >
        {tree.roots.map((p, i) => render(p, 1, i, tree.roots.length))}
      </div>
    </>
  );
}
