/**
 * What is under a pointer. The drawn board is read into boxes (`readScene`), and the choosing is pure, on numbers:
 *
 * - the smallest thing under the point wins;
 * - a small leaf (an exponent, an index: S0 measured boxes of 4.5 × 10 px) is given a minimum hit box. With a mouse it
 *   only helps a click that misses every leaf; with a finger, which lands all round what it aims at, the leaf whose
 *   minimum box the finger is most central in wins, so an exponent gets its share of the base beside it;
 * - a miss takes the nearest within the pointer's reach, and beyond that the tap is in empty space: beside the
 *   nearest line, on one side of it.
 */
import type { PointTree } from "@/lib/board/pointing/tree";
import { MAX_TARGETS, type Direction } from "@/lib/board/pointing/schema";
import { collapse } from "@/lib/board/pointing/tree";
import type { Point, Rect } from "../geometry";
import { bottom, centerX, centerY, right, union } from "../geometry";
import { inkRect } from "../measure";

export type PointerKind = "mouse" | "touch" | "pen";

/** Reach (px) round a miss, and the smallest box a leaf is hit by. */
export const REACH: Record<PointerKind, { radius: number; min: { w: number; h: number } }> = {
  mouse: { radius: 6, min: { w: 9, h: 14 } },
  pen: { radius: 12, min: { w: 14, h: 18 } },
  touch: { radius: 22, min: { w: 24, h: 28 } },
};

/** A thing that can be hit: a path of the tree and where it is, relative to the stage. */
export type Target = { path: string; box: Rect; leaf: boolean };

export type Scene = {
  targets: Target[];
  /** What a tap beside the maths is placed against: lines, rows, a number line's parts, and fields without them. */
  anchors: { path: string; box: Rect }[];
  fields: { path: string; box: Rect }[];
  /** The text of a mark or a note, and what it is about. */
  notes: { path: string; box: Rect }[];
};

export type Hit =
  | { kind: "target"; path: string; /** Whether the point is on it, not just near. */ exact: boolean }
  | { kind: "empty"; paths: string[]; direction: Direction; rel: { fx: number; fy: number } };

const inside = (p: Point, r: Rect) => p.x >= r.x && p.x <= right(r) && p.y >= r.y && p.y <= bottom(r);
const distance = (p: Point, r: Rect) => Math.hypot(Math.max(r.x - p.x, 0, p.x - right(r)), Math.max(r.y - p.y, 0, p.y - bottom(r)));
const area = (r: Rect) => r.w * r.h;

function smallest<T extends { box: Rect }>(items: readonly T[]): T | undefined {
  return items.reduce<T | undefined>((best, t) => (!best || area(t.box) < area(best.box) ? t : best), undefined);
}

/** How far from the middle of a leaf's minimum box a point is: 0 in the middle, 1 at an edge; null outside it. */
function offCentre(p: Point, box: Rect, min: { w: number; h: number }): number | null {
  const dx = Math.abs(p.x - centerX(box)) / (Math.max(box.w, min.w) / 2);
  const dy = Math.abs(p.y - centerY(box)) / (Math.max(box.h, min.h) / 2);
  return dx <= 1 && dy <= 1 ? Math.hypot(dx, dy) : null;
}

function pickLeaf(scene: Scene, p: Point, kind: PointerKind): Target | undefined {
  const min = REACH[kind].min;
  const leaves = scene.targets.filter((t) => t.leaf);
  if (kind === "mouse") {
    const on = smallest(leaves.filter((t) => inside(p, t.box)));
    if (on) return on;
  }
  // The more central the point in a leaf's (minimum) box, the likelier it was meant; a mouse only gets here on a miss.
  const near = leaves.flatMap((t) => {
    if (kind === "mouse" && t.box.w >= min.w && t.box.h >= min.h) return [];
    const off = offCentre(p, t.box, min);
    return off === null ? [] : [{ t, off }];
  });
  return near.sort((a, b) => a.off - b.off || area(a.t.box) - area(b.t.box))[0]?.t;
}

/** What a tap (or a hovering mouse) at `p` means. Null on a board with nothing to point at. */
export function hitScene(scene: Scene, p: Point, kind: PointerKind): Hit | null {
  const note = scene.notes.find((n) => inside(p, n.box));
  if (note) return { kind: "target", path: note.path, exact: true };
  const leaf = pickLeaf(scene, p, kind);
  if (leaf) return { kind: "target", path: leaf.path, exact: inside(p, leaf.box) };
  const on = smallest(scene.targets.filter((t) => inside(p, t.box)));
  if (on) return { kind: "target", path: on.path, exact: true };
  const radius = REACH[kind].radius;
  const near = scene.targets
    .map((t) => ({ t, d: distance(p, t.box) }))
    .filter((c) => c.d <= radius)
    .sort((a, b) => (Math.abs(a.d - b.d) > 0.5 ? a.d - b.d : area(a.t.box) - area(b.t.box)))[0];
  if (near) return { kind: "target", path: near.t.path, exact: false };
  return emptyAt(scene, p);
}

/** How near (px) another field must be for a tap between two fields to name it too. */
const BETWEEN = 120;

const nearestOf = <T extends { box: Rect }>(items: readonly T[], p: Point) =>
  items.reduce<T | undefined>((best, t) => (!best || distance(p, t.box) < distance(p, best.box) ? t : best), undefined);

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Empty space: the nearest line, which side of it, and where in its field (0–1, clamped to the field's box). */
export function emptyAt(scene: Scene, p: Point): Hit | null {
  const anchor = nearestOf(scene.anchors, p);
  if (!anchor) return null;
  const r = anchor.box;
  const direction: Direction = p.y < r.y ? "over" : p.y > bottom(r) ? "under" : p.x < r.x ? "venstre" : "høyre";
  const id = anchor.path.split(".")[0];
  const field = scene.fields.find((f) => f.path === id);
  const box = field?.box ?? r;
  const rel = { fx: round(clamp01((p.x - box.x) / (box.w || 1))), fy: round(clamp01((p.y - box.y) / (box.h || 1))) };
  const other = inside(p, box) ? undefined : nearestOf(scene.fields.filter((f) => f.path !== id && distance(p, f.box) <= BETWEEN), p);
  return { kind: "empty", paths: other ? [anchor.path, other.path] : [anchor.path], direction, rel };
}

/** How near (px) a tap a thing must be to be offered beside what was hit: half a 44 px target. */
const CLOSE = 22;
/** At most this many are offered. */
const OFFERED = 6;

/** What lies close to a tap, `first` before the rest: choices as big as a finger for targets packed together. */
export function nearbyScene(scene: Scene, p: Point, first: string): string[] {
  const near = scene.targets
    .map((t) => ({ t, d: distance(p, t.box) }))
    .filter((c) => c.d <= CLOSE)
    .sort((a, b) => a.d - b.d || area(a.t.box) - area(b.t.box));
  return [...new Set([first, ...near.map((c) => c.t.path)])].slice(0, OFFERED);
}

/** The share of a box that lies in a rectangle. */
function shareIn(box: Rect, lasso: Rect): number {
  const w = Math.min(right(box), right(lasso)) - Math.max(box.x, lasso.x);
  const h = Math.min(bottom(box), bottom(lasso)) - Math.max(box.y, lasso.y);
  return w > 0 && h > 0 && area(box) ? (w * h) / area(box) : 0;
}

/** How much of something with parts must be inside for the lasso to mean all of it, its own signs included. */
const WHOLE = 0.85;

/**
 * What a lasso takes: every leaf at least half inside, and whatever with parts is all but wholly inside, joined into
 * what they make up (2x and eˣ become the factor 2x·eˣ). More than a pointing holds become their lines.
 */
export function lassoScene(scene: Scene, tree: PointTree, lasso: Rect): string[] {
  const share = (t: Target) => shareIn(t.box, lasso);
  const circled = scene.targets.filter((t) => share(t) >= (t.leaf ? 0.5 : WHOLE));
  // A line drawn through something with parts, round none of them: what is half inside, then.
  const taken = circled.length ? circled : scene.targets.filter((t) => share(t) >= 0.5);
  let paths = collapse(tree, new Set(taken.map((t) => t.path)));
  if (paths.length > MAX_TARGETS) {
    const lines = paths.map((p) => tree.nodes.get(p)!.line?.view.id ?? tree.nodes.get(p)!.parent ?? p);
    paths = [...new Set(lines)];
  }
  return paths.slice(0, MAX_TARGETS);
}

/* ── Reading the drawn board ────────────────────────────── */

type Origin = { left: number; top: number };

/** An element's box relative to the stage, cut to what shows through a sideways scroller round it. */
function boxIn(el: Element, origin: Origin): Rect | null {
  const r = el.getBoundingClientRect();
  let { left, right: end } = r;
  const view = el.closest(".lerret-rull")?.getBoundingClientRect();
  if (view?.width) {
    left = Math.max(left, view.left);
    end = Math.min(end, view.right);
  }
  return end > left && r.height > 0 ? { x: left - origin.left, y: r.top - origin.top, w: end - left, h: r.height } : null;
}

const elements = (stage: Element, path: string) => stage.querySelectorAll(`.lerret [data-t="${path}"], .lerret [data-obj="${path}"]`);

/** Where a node of the tree is drawn, relative to `origin`; null when it isn't (scrolled away, or not drawn). */
export function nodeBox(stage: Element, tree: PointTree, path: string, origin: Origin): Rect | null {
  const node = tree.nodes.get(path);
  if (!node) return null;
  const ink = node.kind === "linje" || node.kind === "ledd";
  return union(
    [...elements(stage, path)].flatMap((el) => {
      const box = ink ? inkRect(el, origin) : boxIn(el, origin);
      return box ? [box] : [];
    }),
  );
}

export function readScene(stage: Element, tree: PointTree, origin: Origin): Scene {
  const scene: Scene = { targets: [], anchors: [], fields: [], notes: [] };
  const drawn = new Map<string, Rect>();
  for (const path of tree.nodes.keys()) {
    const box = nodeBox(stage, tree, path, origin);
    if (box) drawn.set(path, box);
  }
  const anchored = new Set<string>();
  for (const [path, box] of drawn) {
    const node = tree.nodes.get(path)!;
    // A graph's objects are hit through the plot's geometry (spot.ts): the box of a drawn curve covers half the plot.
    if (node.kind === "felt" || node.kind === "grafobjekt") continue;
    scene.targets.push({ path, box, leaf: !node.children.some((c) => drawn.has(c)) });
    if (node.kind === "linje" || node.kind === "rad" || node.kind === "tallpunkt" || node.kind === "intervall") {
      scene.anchors.push({ path, box });
      anchored.add(node.field);
    }
  }
  for (const id of tree.roots) {
    const box = drawn.get(id);
    if (!box) continue;
    scene.fields.push({ path: id, box });
    const field = tree.view.fields.find((f) => f.id === id)!;
    // A field with no lines (the task, a note, a graph not drawn yet) is a target itself.
    if (!anchored.has(id)) {
      scene.anchors.push({ path: id, box });
      if (field.kind === "oppgave" || field.kind === "notat" || field.kind === "graf") scene.targets.push({ path: id, box, leaf: false });
    }
    for (const title of elements(stage, id)) {
      const heading = title.querySelector(":scope > .lerret-tittel:not(.sr-only)");
      const at = heading && boxIn(heading, origin);
      if (at) scene.targets.push({ path: id, box: at, leaf: false });
    }
  }
  for (const el of stage.querySelectorAll(".lerret [data-note]")) {
    const path = el.getAttribute("data-note-for")!;
    const box = boxIn(el, origin);
    if (box && tree.nodes.has(path)) scene.notes.push({ path, box });
  }
  return scene;
}
