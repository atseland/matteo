"use client";

/**
 * Pointing without a pointer: the board as a tree (fields → lines → terms), one tab stop with a roving tabindex. It is
 * only seen as the ring the layer draws round the focused thing; a screen reader reads each node's name (names.ts).
 *
 * ← → go to the sibling, ↓ into a term (a row down in a table or sign chart), ↑ out to what holds it (a row up),
 * Home/End to the first or last sibling. Enter points; the space bar marks several first (the keyboard's lasso); Esc
 * steps back. On a graph's curve Enter starts a marker: ← → move it, ↑ ↓ change curve, Enter points there.
 *
 * This is also what makes free pointing meet WCAG 2.2: an exponent is far smaller than 24 × 24 px (2.5.8 Target Size),
 * which is allowed because the tree, and the chips that widen a choice, are equivalent ways to the same target.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { approx, curveAt, holeNear, type GraphView } from "@/lib/board/pointing/graph";
import { MAX_TARGETS } from "@/lib/board/pointing/schema";
import { chainOf, siblingsOf, type PointTree } from "@/lib/board/pointing/tree";
import { objectPath } from "@/lib/board/content";
import { nodeName } from "./names";

export type Spot = { graf: string; x: number; y: number; sti?: string };

export type KeyboardTreeProps = {
  tree: PointTree;
  /** What is pointed at now. */
  selected: readonly string[];
  /** What the space bar has marked. */
  marked: readonly string[];
  onMarked: (paths: string[]) => void;
  onPoint: (paths: string[]) => void;
  onSpot: (spot: Spot) => void;
  /** The node the keyboard stands on (null when it left the tree), for the focus ring. */
  onFocusNode: (path: string | null) => void;
  /** Where the graph marker is, for drawing it. */
  onMarker: (spot: Spot | null) => void;
  /** Closes what is pointed at. */
  onEscape: () => void;
  say: (text: string) => void;
};

export const TREE_HELP =
  "Piltaster til siden går til neste ledd, pil ned går inn, pil opp går ut. Enter peker. Mellomrom merker flere. Escape lukker.";

type Marker = { graf: string; curve: string; x: number };

const graphOf = (tree: PointTree, id: string) => tree.view.fields.find((f): f is GraphView => f.id === id && f.kind === "graf");
const curvesOf = (graph: GraphView) => graph.objects.flatMap((o) => (o.kind === "kurve" ? [o.id] : []));

/** What the marker stands on, in words, and the spot it points at (null where the curve isn't in the window). */
export function markerAt(graph: GraphView, curve: string, x: number): { words: string; spot: Spot | null } {
  const hole = holeNear(graph, curve, x);
  if (hole) return { words: `x = ${approx(hole.x)}: et hull i kurven`, spot: { graf: graph.id, x: hole.x, y: hole.y, sti: objectPath(graph.id, hole.id) } };
  const at = curveAt(graph, curve, x);
  if (!at) return { words: `x ≈ ${approx(x)}: ${curve} er ikke definert`, spot: null };
  if (at.y < Math.min(...graph.y) || at.y > Math.max(...graph.y)) return { words: `x ≈ ${approx(x)}: ${curve} er utenfor vinduet`, spot: null };
  return { words: `x ≈ ${approx(x)}: ${curve}(x) ≈ ${approx(at.y)}`, spot: { graf: graph.id, x, y: at.y, sti: objectPath(graph.id, curve) } };
}

/** The node still on the board that `path` was, or was in. */
function present(tree: PointTree, path: string | null): string | null {
  for (let p = path; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : null) if (tree.nodes.has(p)) return p;
  return tree.roots[0] ?? null;
}

export function KeyboardTree({ tree, selected, marked, onMarked, onPoint, onSpot, onFocusNode, onMarker, onEscape, say }: KeyboardTreeProps) {
  const help = useId();
  const [at, setAt] = useState<string | null>(null);
  const [marker, setMarker] = useState<Marker | null>(null);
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
    setMarker(null);
    onMarker(null);
  };

  const place = (next: Marker, lead = "") => {
    const graph = graphOf(tree, next.graf)!;
    const found = markerAt(graph, next.curve, next.x);
    setMarker(next);
    onMarker(found.spot ?? { graf: next.graf, x: next.x, y: NaN });
    say(`${lead}${found.words}`);
  };

  /** Moves the marker; true when the key was one of its own. */
  const markerKey = (key: string, shift: boolean): boolean => {
    const graph = marker && graphOf(tree, marker.graf);
    if (!marker || !graph) return false;
    const [lo, hi] = [Math.min(...graph.x), Math.max(...graph.x)];
    const step = (hi - lo) / (shift ? 8 : 40);
    const to = (x: number) => place({ ...marker, x: Math.min(hi, Math.max(lo, x)) });
    if (key === "ArrowLeft") to(marker.x - step);
    else if (key === "ArrowRight") to(marker.x + step);
    else if (key === "PageDown") to(marker.x - (hi - lo) / 8);
    else if (key === "PageUp") to(marker.x + (hi - lo) / 8);
    else if (key === "Home") to(lo);
    else if (key === "End") to(hi);
    else if (key === "ArrowUp" || key === "ArrowDown") {
      const curves = curvesOf(graph);
      const next = curves[(curves.indexOf(marker.curve) + (key === "ArrowDown" ? 1 : curves.length - 1)) % curves.length];
      place({ ...marker, curve: next }, `Grafen til ${next}. `);
    } else if (key === "Enter" || key === " ") {
      const { spot, words } = markerAt(graph, marker.curve, marker.x);
      if (!spot) say(words);
      else {
        drop();
        onSpot(spot);
      }
    } else if (key === "Escape") {
      drop();
      say("Markøren er borte.");
    } else return false;
    return true;
  };

  /** Enter: the marked ones, a marker on a curve, or the node itself. */
  const enter = () => {
    if (marked.length) {
      onPoint([...marked]);
      onMarked([]);
      return;
    }
    const node = tree.nodes.get(active)!;
    const graph = graphOf(tree, node.field);
    if (graph) {
      const object = node.kind === "grafobjekt" ? graph.objects[node.col!] : undefined;
      const curve = object?.kind === "kurve" ? object.id : node.kind === "felt" ? curvesOf(graph)[0] : undefined;
      if (curve) {
        place(
          { graf: graph.id, curve, x: (graph.x[0] + graph.x[1]) / 2 },
          `Markør på grafen til ${curve}. Pil til venstre og høyre flytter, Enter peker, Escape går tilbake. `,
        );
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
