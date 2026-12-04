/**
 * Reads boxes off the drawn board. Marks go round the ink: KaTeX's element boxes include struts and hidden helpers,
 * so a term's box is the union of its glyphs and rules. Called from a frame callback, never while rendering.
 */
import { TARGET_PATH } from "@/lib/board/content";
import { ROLE_STYLES } from "@/lib/board/palette";
import { ROLE_SLOTS, type RoleSlot } from "@/lib/board/roles";
import { TERM_PATH } from "@/lib/math/katex";
import { union, type Rect } from "./geometry";
import type { Measurement } from "./marks";

/** KaTeX's drawn parts that hold no text: fraction bars, box borders, radicals; and the room made for a gap. */
const RULES = '.frac-line, .overline-line, .underline-line, .fbox, .hide-tail, [data-r="luke"]';

type Box = { left: number; top: number; right: number; bottom: number };

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** What scrolls sideways on the board: a wide formula, a table or sign chart, and an equation too wide for its line. */
const SCROLLERS = ".formel-scroll, .lerret-rull, .lerret-linje[data-overwide] > .lerret-likning";

/** The part of a box that shows through every scroller round `at`; null when none of it does. */
function clipped(box: Box, at: Element): Box | null {
  let { left, right } = box;
  for (let scroller = at.closest(SCROLLERS); scroller; scroller = scroller.parentElement?.closest(SCROLLERS) ?? null) {
    const view = scroller.getBoundingClientRect();
    if (!view.width) continue;
    left = Math.max(left, view.left);
    right = Math.min(right, view.right);
    if (right <= left) return null;
  }
  return { ...box, left, right };
}

/** Whether all of an element shows through the scrollers round it: an input can only lie over a gap that does. */
function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const shown = r.width > 0 ? clipped(boxOf(r), el) : null;
  return shown !== null && shown.left <= r.left + 1 && shown.right >= r.right - 1;
}

type Drawn = { box: Box; at: Element };

/** The boxes of what a KaTeX tree draws, glyphs and rules, each with the element it is clipped from. */
function glyphBoxes(root: Element): Drawn[] {
  const out: Drawn[] = [];
  const add = (r: DOMRect, at: Element) => {
    if (r.width > 0 && r.height > 0) out.push({ box: boxOf(r), at });
  };
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = root.ownerDocument.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.replace(/[\s\u200b]/g, "") || !node.parentElement) continue;
    range.selectNodeContents(node);
    if (typeof range.getClientRects !== "function") break;
    for (const r of range.getClientRects()) add(r, node.parentElement);
  }
  if (root.matches(RULES)) add(root.getBoundingClientRect(), root);
  for (const el of root.querySelectorAll(RULES)) add(el.getBoundingClientRect(), el);
  return out;
}

/**
 * An element's ink, relative to `origin`: of the formulas in it, or its own box when it holds none. A whole field is
 * its own box: its text counts as much as its formulas. Only what shows through the scrollers counts, and something
 * scrolled wholly out of sight has no box, so no mark is left lying over what stands there instead.
 */
export function inkRect(el: Element, origin: { left: number; top: number }): Rect | null {
  const trees = el.closest(".katex-html") ? [el] : el.hasAttribute("data-obj") ? [] : [...el.querySelectorAll(".katex-html")];
  // A line's row is as wide as its field: only its formulas count as the line.
  const formulas = el.hasAttribute("data-line") ? trees.filter((t) => t.closest(".lerret-formel")) : trees;
  const relative = (b: Box): Rect => ({ x: b.left - origin.left, y: b.top - origin.top, w: b.right - b.left, h: b.bottom - b.top });
  const visible = (drawn: readonly Drawn[]) => union(drawn.flatMap((d) => clipped(d.box, d.at) ?? []).map(relative));
  const glyphs = formulas.flatMap(glyphBoxes);
  if (glyphs.length) return visible(glyphs);
  const own = el.getBoundingClientRect();
  return own.width > 0 && own.height > 0 ? visible([{ box: boxOf(own), at: el }]) : null;
}

/** The room before the ✓ (canvas.css, .lerret-sjekk). */
const CHECK_GAP = 10;

/**
 * Whether a line's two sides can't stand beside each other: its left side and the widest unbreakable piece of the rest
 * don't fit, or a long left side would force the rest to wrap. Read only from what is the same however the line is
 * laid out (KaTeX's unbreakable pieces, the line's width, the ✓ itself), so the answer can't flip back and forth.
 */
/**
 * Whether a line that goes on from a sign («= …») has no room under the signs above it, after the left sides' column:
 * it then moves to the left margin (and scrolls there if it must), and is never broken at its «=». Read from the grid's
 * tracks, which the line's own place doesn't change, so it settles. A line without a left column starts at the margin.
 */
function continuationTooWide(line: Element, rest: number): boolean {
  const list = line.parentElement;
  if (!list || !line.querySelector(".lerret-venstre")) return false;
  const tracks = (window.getComputedStyle(list).gridTemplateColumns.match(/[\d.]+px/g) ?? []).map(parseFloat);
  const gutter = line.querySelector(".lerret-tegn") ? tracks.shift() : 0;
  const lhs = tracks[0];
  if (gutter === undefined || lhs === undefined || !lhs) return false;
  return rest > line.getBoundingClientRect().width - gutter - lhs + 1;
}

/**
 * Whether a line's ✓ (and «for x ≠ 2») doesn't fit after its formula in the room the formula has: it then stands under
 * the formula's right end. Read from the formula's own pieces and the row's room, which don't depend on where the ✓
 * stands, so it settles.
 */
function checkUnder(line: Element): boolean {
  const rad = line.querySelector(".lerret-rad");
  const check = rad?.querySelector(".lerret-sjekk");
  if (!rad || !check) return false;
  const width = Math.max(0, ...[...check.children].map((c) => c.getBoundingClientRect().width));
  if (!width) return false;
  const formula = [...rad.querySelectorAll(".lerret-hoyre .katex-html > .katex-base")].reduce((sum, b) => sum + b.getBoundingClientRect().width, 0);
  return formula > 0 && formula + CHECK_GAP + width > rad.getBoundingClientRect().width + 0.5;
}

function tooWide(line: Element): boolean {
  const pieces = (side: string) => [...line.querySelectorAll(`${side} .katex-html > .katex-base`)].map((b) => b.getBoundingClientRect().width);
  const left = pieces(".lerret-venstre").reduce((a, b) => a + b, 0);
  if (!left) return continuationTooWide(line, pieces(".lerret-hoyre").reduce((a, b) => a + b, 0));
  const rest = pieces(".lerret-hoyre");
  const wide = (el: Element) => el.getBoundingClientRect().width;
  const gutter = line.querySelector(".lerret-tegn");
  // The ✓ by what it holds, not by its cell, which is the whole row once the line scrolls.
  const check = Math.max(0, ...[...(line.querySelector(".lerret-sjekk")?.children ?? [])].map(wide));
  const room = wide(line) - (gutter ? wide(gutter) : 0) - (check ? check + CHECK_GAP : 0);
  if (room <= 0) return false;
  return left + Math.max(0, ...rest) > room || (left > room * 0.6 && left + rest.reduce((a, b) => a + b, 0) > room);
}

/** The element a path names: a term, a line or a cell; a field; or, for something in a graph, the graph. */
export function elementFor(root: Element, path: string): Element | null {
  // A term path, or a graph object by the tutor's own id (g.A): neither can hold anything a selector reads.
  if (!TERM_PATH.test(path) && !TARGET_PATH.test(path)) return null;
  const field = path.split(".")[0];
  return root.querySelector(`[data-t="${path}"]`) ?? root.querySelector(`[data-obj="${path}"]`) ?? root.querySelector(`[data-graph][data-obj="${field}"]`);
}

const hasSign = (slot: RoleSlot) => slot !== "luke" && (ROLE_STYLES[slot].lines.length > 0 || ROLE_STYLES[slot].frame);

export function measureBoard(root: HTMLElement, paths: readonly string[]): Measurement {
  const outer = root.getBoundingClientRect();
  const origin = { left: outer.left + root.clientLeft, top: outer.top + root.clientTop };
  const rectOf = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
  };

  // No prototype: ids come from the board.
  const targets: Measurement["targets"] = Object.create(null);
  for (const path of paths) {
    const el = elementFor(root, path);
    const rect = el && inkRect(el, origin);
    if (rect) targets[path] = rect;
  }

  const lines: Measurement["lines"] = Object.create(null);
  const gaps: Measurement["gaps"] = Object.create(null);
  const overwide: string[] = [];
  const under: string[] = [];
  for (const el of root.querySelectorAll("[data-line]")) {
    const id = el.getAttribute("data-t")!;
    const rect = inkRect(el, origin);
    if (rect) lines[id] = rect;
    if (tooWide(el)) overwide.push(id);
    else if (checkUnder(el)) under.push(id);
    const box = el.querySelector('.katex-html [data-r="luke"]');
    if (box && inView(box)) {
      const r = box.getBoundingClientRect();
      const line = el.getBoundingClientRect();
      gaps[id] = { x: r.left - line.left, y: r.top - line.top, w: r.width, h: r.height, of: el.getAttribute("data-measure") ?? "" };
    }
  }

  const blocks = [...root.querySelectorAll("[data-block]")].map(rectOf).filter((r) => r.w > 0 && r.h > 0);
  const notes = [...root.querySelectorAll("[data-note]")].map((el) => ({ id: el.getAttribute("data-note")!, target: el.getAttribute("data-note-for")!, rect: rectOf(el) }));

  const signs: Measurement["signs"] = [];
  for (const el of root.querySelectorAll(".katex-html [data-r]")) {
    const slot = el.getAttribute("data-r") as RoleSlot;
    if (!ROLE_SLOTS.includes(slot) || !hasSign(slot)) continue;
    const rect = inkRect(el, origin);
    if (rect) signs.push({ slot, rect });
  }

  const heights: Measurement["heights"] = Object.create(null);
  for (const el of root.querySelectorAll("[data-obj]")) {
    const h = el.getBoundingClientRect().height;
    if (h > 0) heights[el.getAttribute("data-obj")!] = Math.ceil(h);
  }

  return { width: root.clientWidth, height: root.clientHeight, targets, lines, blocks, notes, signs, gaps, heights, overwide, checkUnder: under };
}
