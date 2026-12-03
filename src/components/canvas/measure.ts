/**
 * Reads boxes off the drawn board. Marks go round the ink: KaTeX's element boxes include struts and hidden helpers,
 * so a term's box is the union of its glyphs and rules. Called from a frame callback, never while rendering.
 */
import { ROLE_STYLES } from "@/lib/board/palette";
import { ROLE_SLOTS, type RoleSlot } from "@/lib/board/roles";
import { TERM_PATH } from "@/lib/math/katex";
import { union, type Rect } from "./geometry";
import type { Measurement } from "./marks";

/** KaTeX's drawn parts that hold no text: fraction bars, box borders, radicals; and the room made for a gap. */
const RULES = '.frac-line, .overline-line, .underline-line, .fbox, .hide-tail, [data-r="luke"]';

type Box = { left: number; top: number; right: number; bottom: number };

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** The part of a box that shows inside the formula's own sideways scroll. */
function clipped(box: Box, at: Element): Box | null {
  const scroller = at.closest(".formel-scroll");
  if (!scroller) return box;
  const view = scroller.getBoundingClientRect();
  if (!view.width) return box;
  const left = Math.max(box.left, view.left);
  const rightEdge = Math.min(box.right, view.right);
  return rightEdge > left ? { ...box, left, right: rightEdge } : null;
}

/** Whether all of an element shows inside the formula's scroll: an input can only lie over a gap that does. */
function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 0) return false;
  const view = el.closest(".formel-scroll")?.getBoundingClientRect();
  return !view?.width || (r.left >= view.left - 1 && r.right <= view.right + 1);
}

/** The boxes of what a KaTeX tree draws: its glyphs and rules. */
function glyphBoxes(root: Element): Box[] {
  const out: Box[] = [];
  const add = (r: DOMRect, at: Element) => {
    if (r.width <= 0 || r.height <= 0) return;
    const box = clipped(boxOf(r), at);
    if (box) out.push(box);
  };
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = root.ownerDocument.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.replace(/[\s​]/g, "") || !node.parentElement) continue;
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
 * its own box: its text counts as much as its formulas.
 */
export function inkRect(el: Element, origin: { left: number; top: number }): Rect | null {
  const trees = el.closest(".katex-html") ? [el] : el.hasAttribute("data-obj") ? [] : [...el.querySelectorAll(".katex-html")];
  // A line's row is as wide as its field: only its formulas count as the line.
  const formulas = el.hasAttribute("data-line") ? trees.filter((t) => t.closest(".lerret-formel")) : trees;
  const relative = (b: Box): Rect => ({ x: b.left - origin.left, y: b.top - origin.top, w: b.right - b.left, h: b.bottom - b.top });
  const glyphs = union(formulas.flatMap(glyphBoxes).map(relative));
  if (glyphs) return glyphs;
  const own = el.getBoundingClientRect();
  return own.width > 0 && own.height > 0 ? relative(boxOf(own)) : null;
}

/** The element a path names: a term, a line or a cell; a field; or, for something in a graph, the graph. */
export function elementFor(root: Element, path: string): Element | null {
  if (!TERM_PATH.test(path)) return null;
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

  const targets: Measurement["targets"] = {};
  for (const path of paths) {
    const el = elementFor(root, path);
    const rect = el && inkRect(el, origin);
    if (rect) targets[path] = rect;
  }

  const lines: Measurement["lines"] = {};
  const gaps: Measurement["gaps"] = {};
  for (const el of root.querySelectorAll("[data-line]")) {
    const id = el.getAttribute("data-t")!;
    const rect = inkRect(el, origin);
    if (rect) lines[id] = rect;
    const box = el.querySelector('.katex-html [data-r="luke"]');
    if (box && inView(box)) {
      const r = box.getBoundingClientRect();
      const line = el.getBoundingClientRect();
      gaps[id] = { x: r.left - line.left, y: r.top - line.top, w: r.width, h: r.height };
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

  return { width: root.clientWidth, height: root.clientHeight, targets, lines, blocks, notes, signs, gaps };
}
