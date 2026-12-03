/**
 * The mark layer's geometry: pure functions from measured boxes (relative to the canvas) to SVG paths. Nothing here
 * touches the DOM, so the shapes and the arrow routing can be tested with numbers.
 *
 * Marks are drawn round the ink, with air: a ring never crosses the term it circles, and an arrow leaves its ends
 * above or below and takes the route that crosses the fewest other formulas.
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export const right = (r: Rect) => r.x + r.w;
export const bottom = (r: Rect) => r.y + r.h;
export const centerX = (r: Rect) => r.x + r.w / 2;
export const centerY = (r: Rect) => r.y + r.h / 2;

export function grow(r: Rect, dx: number, dy = dx): Rect {
  return { x: r.x - dx, y: r.y - dy, w: r.w + 2 * dx, h: r.h + 2 * dy };
}

export function union(rects: readonly Rect[]): Rect | null {
  const solid = rects.filter((r) => r.w > 0 && r.h > 0);
  if (!solid.length) return null;
  const x = Math.min(...solid.map((r) => r.x));
  const y = Math.min(...solid.map((r) => r.y));
  return { x, y, w: Math.max(...solid.map(right)) - x, h: Math.max(...solid.map(bottom)) - y };
}

const inside = (p: Point, r: Rect) => p.x > r.x && p.x < right(r) && p.y > r.y && p.y < bottom(r);

const n = (v: number) => Math.round(v * 10) / 10;
const pt = (x: number, y: number) => `${n(x)},${n(y)}`;

/** The room a ring takes round a term. */
export const ringBox = (box: Rect) => grow(box, box.w < 90 ? 3 : 8, 6);

/**
 * A hand-drawn loop round a box: a squarish oval (so wide lines aren't crossed at their corners) that starts at the
 * top, is drawn clockwise with uneven corners, and comes back to its own start. (A pen's overshoot beside the start
 * read as a second, stray stroke.) A short term gets less room at the sides, so the loop stays off the sign beside it.
 */
export function ringPath(box: Rect): string {
  const r = ringBox(box);
  const cx = centerX(r);
  const cy = centerY(r);
  const rx = r.w / 2;
  const ry = r.h / 2;
  // How square the loop is: the corner radius, never more than half a side.
  const k = Math.min(16, rx, ry);
  const start = pt(cx, r.y - 1);
  return [
    `M${start}`,
    `L${pt(right(r) - k, r.y - 1)}`,
    `C${pt(right(r) + 2, r.y - 1)} ${pt(right(r) + 2, cy - ry * 0.4)} ${pt(right(r) + 1, cy)}`,
    `C${pt(right(r) + 1, bottom(r) - ry * 0.3)} ${pt(right(r), bottom(r) + 1)} ${pt(right(r) - k, bottom(r) + 1)}`,
    `L${pt(r.x + k, bottom(r) + 2)}`,
    `C${pt(r.x - 2, bottom(r) + 2)} ${pt(r.x - 2, cy + ry * 0.4)} ${pt(r.x - 1, cy - 1)}`,
    `C${pt(r.x, r.y + ry * 0.2)} ${pt(r.x + 1, r.y - 3)} ${pt(r.x + k, r.y - 3)}`,
    `L${start}`,
    "Z",
  ].join(" ");
}

/** The marker band (tusj) behind a term: a little wider than the ink, with uneven ends as a marker leaves them. */
export function bandPath(box: Rect): string {
  const r = grow(box, 4, 1);
  return `M${pt(r.x + 2, r.y + 1)} L${pt(right(r), r.y)} L${pt(right(r) - 2, bottom(r) - 1)} L${pt(r.x, bottom(r))} Z`;
}

/** A slanted stroke through a term: what disappears. */
export function strikePath(box: Rect): string {
  return `M${pt(box.x - 2, bottom(box) - box.h * 0.12)} L${pt(right(box) + 2, box.y + box.h * 0.12)}`;
}

/** A stroke under a term, bowed a little. */
export function underlinePath(box: Rect, offset = 3): string {
  const y = bottom(box) + offset;
  return `M${pt(box.x - 1, y)} Q${pt(centerX(box), y + 1.8)} ${pt(right(box) + 1, y - 0.5)}`;
}

/** A role's sign: a straight line under (a derivative) or over (roles 3 and 4) a term. */
export function signPath(box: Rect, side: "under" | "over"): string {
  const y = side === "under" ? bottom(box) + 1 : box.y - 1;
  return `M${pt(box.x, y)} L${pt(right(box), y)}`;
}

/**
 * The short stroke from a term to its note: from the term's edge nearest the note to the note's. Null when there is no
 * room for one, or when the note stands so far to the side that the stroke would lie along the line.
 */
export function connectorPath(target: Rect, note: Rect, others: readonly Rect[] = []): string | null {
  const below = note.y >= bottom(target) - 2;
  const above = bottom(note) <= target.y + 2;
  if (!below && !above) return null;
  const y1 = below ? bottom(target) + 2 : target.y - 2;
  const y2 = below ? note.y - 1 : bottom(note) + 1;
  const rise = below ? y2 - y1 : y1 - y2;
  if (rise < 3) return null;
  // The other notes between the term and this one (stacked under the same line): the stroke goes round them.
  const between = others.filter((r) => right(r) > Math.min(target.x, note.x) && r.x < Math.max(right(target), right(note)) && bottom(r) > Math.min(y1, y2) && r.y < Math.max(y1, y2));
  const clear = (x1: number, x2: number) =>
    between.every((r) => {
      for (let k = 0; k <= 16; k++) {
        const x = x1 + ((x2 - x1) * k) / 16;
        const y = y1 + ((y2 - y1) * k) / 16;
        if (x > r.x - 3 && x < right(r) + 3 && y > r.y - 3 && y < bottom(r) + 3) return false;
      }
      return true;
    });
  const x1 = centerX(target);
  const x2 = Math.min(Math.max(x1, note.x + 10), right(note) - 10);
  if (Math.abs(x2 - x1) > Math.max(24, rise * 2)) return null;
  if (clear(x1, x2)) return `M${pt(x1, y1)} L${pt(x2, y2)}`;
  // Straight down beside the notes between, where the term and this note both reach.
  const lo = Math.max(target.x + 4, note.x + 10);
  const hi = Math.min(right(target) - 4, right(note) - 10);
  for (const x of [...between.map((r) => right(r) + 8), ...between.map((r) => r.x - 8)].sort((p, q) => Math.abs(p - x1) - Math.abs(q - x1))) {
    if (x >= lo && x <= hi && clear(x, x)) return `M${pt(x, y1)} L${pt(x, y2)}`;
  }
  // Round them on the left: down (or up) left of everything between, then into the note's side.
  const xl = Math.min(note.x, ...between.map((r) => r.x)) - 8;
  if (xl < 1) return null;
  const mid = centerY(note);
  const start = Math.max(target.x + 4, xl);
  return `M${pt(start, y1)} L${pt(xl, y1 + (below ? 6 : -6))} L${pt(xl, mid)} L${pt(note.x - 1, mid)}`;
}

type Side = "top" | "bottom" | "left" | "right";

const OUT: Record<Side, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

function anchor(r: Rect, side: Side, gap: number): Point {
  if (side === "top") return { x: centerX(r), y: r.y - gap };
  if (side === "bottom") return { x: centerX(r), y: bottom(r) + gap };
  if (side === "left") return { x: r.x - gap, y: centerY(r) };
  return { x: right(r) + gap, y: centerY(r) };
}

export type Route = {
  path: string;
  start: Point;
  c1: Point;
  c2: Point;
  end: Point;
  /** How many sample points of the curve lie on an obstacle. */
  crossings: number;
};

const bezier = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

const SAMPLES = 40;

/**
 * An arrow between two terms: of the curves that leave and arrive at each side, the one that crosses the fewest
 * obstacles (the other formulas, the notes and the ends themselves), then the shortest. `bounds` keeps it on the board.
 */
export function routeArrow(from: Rect, to: Rect, obstacles: readonly Rect[], bounds: { w: number; h: number }): Route {
  const sides: Side[] = ["top", "bottom", "right", "left"];
  // The ends are obstacles too: a curve must not run back over the term it leaves or arrives at.
  const solid = [...obstacles, from, to];
  let best: { route: Route; cost: number } | null = null;
  for (const a of sides) {
    for (const b of sides) {
      const start = anchor(from, a, 4);
      const end = anchor(to, b, 6);
      const dist = Math.hypot(end.x - start.x, end.y - start.y);
      for (const reach of [Math.min(64, Math.max(22, dist * 0.35)), Math.min(110, Math.max(44, dist * 0.55))]) {
        const c1 = { x: start.x + OUT[a].x * reach, y: start.y + OUT[a].y * reach };
        const c2 = { x: end.x + OUT[b].x * reach, y: end.y + OUT[b].y * reach };
        let crossings = 0;
        let outside = 0;
        let length = 0;
        let prev = start;
        for (let i = 1; i <= SAMPLES; i++) {
          const t = i / SAMPLES;
          const p = { x: bezier(start.x, c1.x, c2.x, end.x, t), y: bezier(start.y, c1.y, c2.y, end.y, t) };
          length += Math.hypot(p.x - prev.x, p.y - prev.y);
          prev = p;
          if (i < SAMPLES && solid.some((o) => inside(p, grow(o, 1)))) crossings++;
          if (p.x < 0 || p.y < 0 || p.x > bounds.w || p.y > bounds.h) outside++;
        }
        const cost = crossings * 1000 + outside * 400 + length;
        if (!best || cost < best.cost) {
          const path = `M${pt(start.x, start.y)} C${pt(c1.x, c1.y)} ${pt(c2.x, c2.y)} ${pt(end.x, end.y)}`;
          best = { route: { path, start, c1, c2, end, crossings }, cost };
        }
      }
    }
  }
  return best!.route;
}

/** An arrowhead at a route's end, pointing the way the curve arrives. */
export function arrowHead(route: Route, size = 8): string {
  const dx = route.end.x - route.c2.x;
  const dy = route.end.y - route.c2.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const tip = { x: route.end.x + ux * 2, y: route.end.y + uy * 2 };
  const base = { x: tip.x - ux * size, y: tip.y - uy * size };
  const half = size * 0.55;
  return `M${pt(tip.x, tip.y)} L${pt(base.x - uy * half, base.y + ux * half)} L${pt(base.x + uy * half, base.y - ux * half)} Z`;
}

export const BADGE_RADIUS = 10;

/**
 * Where a numbered badge sits by a term: above its right corner, moved right past badges already there, and kept on
 * the board.
 */
export function badgeAt(target: Rect, taken: readonly Point[], bounds: { w: number; h: number }): Point {
  const R = BADGE_RADIUS;
  const y = Math.max(R + 1, target.y - R + 2);
  let x = Math.min(right(target) + R - 3, bounds.w - R - 1);
  const clash = (cx: number) => taken.some((p) => Math.hypot(p.x - cx, p.y - y) < 2 * R + 1);
  while (clash(x) && x + 2 * R + 2 <= bounds.w - R) x += 2 * R + 2;
  while (clash(x) && x - 2 * R - 2 >= R) x -= 2 * R + 2;
  return { x: n(x), y: n(y) };
}
