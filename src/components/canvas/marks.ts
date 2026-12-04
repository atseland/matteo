/**
 * From the board's marks and the measured boxes to what the mark layer draws. Two layers: behind the content (the
 * marker band and the glow, so text keeps its contrast on them) and over it (rings, strokes, arrows, badges, the roles'
 * signs). Pure: the measuring is in measure.ts.
 */
import type { MarkView } from "@/lib/board/content";
import { ROLE_STYLES } from "@/lib/board/palette";
import type { RoleSlot } from "@/lib/board/roles";
import {
  arrowHead,
  badgeAt,
  bandPath,
  bottom,
  centerX,
  centerY,
  connectorPath,
  grow,
  right,
  ringBox,
  ringPath,
  routeArrow,
  signPath,
  strikePath,
  underlinePath,
  type Point,
  type Rect,
} from "./geometry";
import { arrowNumbers, within } from "./layout";

/** What measure.ts reads off the drawn board, all relative to the canvas (gaps: to their line). */
export type Measurement = {
  width: number;
  height: number;
  /** The ink of everything a mark or a highlight targets, by path. */
  targets: Record<string, Rect>;
  /** The ink of every line, by line id. */
  lines: Record<string, Rect>;
  /** Other things an arrow goes round: titles, fields that aren't lines, the gap's input. */
  blocks: Rect[];
  /** The notes in the flow, with what each is about. */
  notes: { id: string; target: string; rect: Rect }[];
  /** Terms whose role has a sign besides its colour. */
  signs: { slot: RoleSlot; rect: Rect }[];
  /**
   * The box a gap's input covers, by line id, relative to the line's element, with the line's `data-measure` it was
   * read from: a box of another layout or another formula is not used.
   */
  gaps: Record<string, Rect & { of: string }>;
  /** Each field's height, by id: what the two columns are stacked by. */
  heights: Record<string, number>;
  /** Lines whose two sides don't fit beside each other: each scrolls as one equation. */
  overwide: string[];
  /** Lines whose ✓ doesn't fit after the formula: it goes under the formula's right end. */
  checkUnder: string[];
};

/** A short glow on a target (the tutor's «uthev»); the caller removes it when its time is up. */
export type Highlight = { id: string; target: string; /** Words to light up in the task's text. */ word?: string };

export type Shape =
  | { kind: "band"; key: string; d: string }
  | { kind: "glow"; key: string; rect: Rect }
  | { kind: "stroke"; key: string; mark: "ring" | "stryk" | "understrek" | "pil"; d: string }
  | { kind: "head"; key: string; d: string }
  | { kind: "connector"; key: string; d: string }
  | { kind: "outline"; key: string; rect: Rect }
  | { kind: "badge"; key: string; at: Point; number: number }
  | { kind: "sign"; key: string; d: string; slot: RoleSlot; line: "solid" | "dashed" | "dotted" }
  | { kind: "frame"; key: string; rect: Rect; slot: RoleSlot };

export type Drawing = { back: Shape[]; front: Shape[] };

/** A record's own entry: ids come from the board, and «constructor» is a perfectly good one. */
export const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

/** A note further than this (px) from its target isn't joined to it with a stroke. */
const FAR_NOTE = 56;

/** An arrow that would cross more than this much of other formulas is drawn as a pair of badges instead. */
const TOO_CROSSED = 6;

/**
 * The obstacles between an arrow's ends: every other line, notes and blocks, and of the lines the ends are in, what
 * stands left and right of the end.
 */
export function obstaclesFor(m: Measurement, from: string, to: string): Rect[] {
  const ends = [own(m.targets, from), own(m.targets, to)].filter((r) => r !== undefined);
  // A table or a graph an end is in can't be gone round.
  const holds = (outer: Rect) => ends.some((e) => centerX(e) > outer.x && centerX(e) < right(outer) && centerY(e) > outer.y && centerY(e) < bottom(outer));
  const out: Rect[] = [...m.blocks, ...m.notes.map((n) => n.rect)].filter((r) => !holds(r));
  for (const [id, line] of Object.entries(m.lines)) {
    const inLine = [from, to].filter((p) => within(p, id));
    if (!inLine.length) {
      out.push(line);
      continue;
    }
    const boxes = inLine.map((p) => own(m.targets, p)).filter((r) => r !== undefined);
    const lo = Math.min(...boxes.map((b) => b.x));
    const hi = Math.max(...boxes.map(right));
    if (lo - line.x > 4) out.push({ x: line.x, y: line.y, w: lo - line.x - 3, h: line.h });
    if (right(line) - hi > 4) out.push({ x: hi + 3, y: line.y, w: right(line) - hi - 3, h: line.h });
  }
  return out;
}

export function drawMarks(marks: readonly MarkView[], highlights: readonly Highlight[], m: Measurement, wide: boolean): Drawing {
  const back: Shape[] = [];
  const front: Shape[] = [];
  const badges: Point[] = [];
  const bounds = { w: m.width, h: m.height };
  const arrows = arrowNumbers(marks);

  for (const [i, sign] of m.signs.entries()) {
    const style = ROLE_STYLES[sign.slot];
    if (style.frame) front.push({ kind: "frame", key: `f${i}`, rect: grow(sign.rect, 3, 2), slot: sign.slot });
    for (const side of style.lines) front.push({ kind: "sign", key: `s${i}${side}`, d: signPath(sign.rect, side), slot: sign.slot, line: style.line });
  }

  for (const h of highlights) {
    const box = own(m.targets, h.target);
    // A word in the task's text is lit in the text itself.
    if (box && !h.word) back.push({ kind: "glow", key: `h-${h.id}`, rect: grow(box, 6, 4) });
  }

  for (const mark of marks) {
    const key = `m-${mark.id}`;
    if (mark.kind === "pil") {
      const a = own(m.targets, mark.from);
      const b = own(m.targets, mark.to);
      if (!a || !b) continue;
      // An arrow from inside a ring leaves from outside it.
      const clear = (end: string, box: Rect) => {
        const ring = marks.find((k) => k.kind === "ring" && within(end, k.target));
        const ringed = ring && "target" in ring ? own(m.targets, ring.target) : undefined;
        return ringed ? ringBox(ringed) : box;
      };
      const route = wide ? routeArrow(clear(mark.from, a), clear(mark.to, b), obstaclesFor(m, mark.from, mark.to), bounds) : null;
      if (route && route.crossings <= TOO_CROSSED) {
        front.push({ kind: "stroke", key, mark: "pil", d: route.path }, { kind: "head", key: `${key}-head`, d: arrowHead(route) });
        continue;
      }
      // One column (or no free way across): the same number at both ends.
      for (const [end, box] of [a, b].entries()) {
        const at = badgeAt(box, badges, bounds);
        badges.push(at);
        front.push({ kind: "badge", key: `${key}-${end}`, at, number: arrows.get(mark.id) ?? 1 });
      }
      continue;
    }
    const box = own(m.targets, mark.target);
    if (!box) continue;
    if (mark.kind === "tusj") back.push({ kind: "band", key, d: bandPath(box) });
    else if (mark.kind === "ring") front.push({ kind: "stroke", key, mark: "ring", d: ringPath(box) });
    else if (mark.kind === "stryk") front.push({ kind: "stroke", key, mark: "stryk", d: strikePath(box) });
    else if (mark.kind === "understrek") front.push({ kind: "stroke", key, mark: "understrek", d: underlinePath(box) });
  }

  for (const note of m.notes) {
    const term = own(m.targets, note.target);
    if (!term) continue;
    // From the ring round the term when there is one, so the stroke doesn't start inside it.
    const ringed = marks.some((k) => k.kind === "ring" && k.target === note.target);
    const box = ringed ? ringBox(term) : term;
    const away = Math.max(note.rect.y - bottom(box), box.y - bottom(note.rect));
    // A note far from its target (a row high up in a table): a long stroke would cross what lies between, so the
    // target gets an outline instead.
    if (away > FAR_NOTE) {
      if (!ringed) front.push({ kind: "outline", key: `c-${note.id}`, rect: grow(term, 6, 3) });
      continue;
    }
    // Never across another note's words: the notes about one line stack, and the stroke goes round those between.
    const d = connectorPath(box, note.rect, m.notes.filter((n) => n.id !== note.id).map((n) => n.rect));
    if (d) front.push({ kind: "connector", key: `c-${note.id}`, d });
  }

  return { back, front };
}

/** The paths the measuring has to find: what marks, highlights and notes point at. */
export function targetPaths(marks: readonly MarkView[], highlights: readonly Highlight[], notes: readonly { target: string }[]): string[] {
  const out = new Set<string>();
  for (const m of marks) {
    if (m.kind === "pil") out.add(m.from).add(m.to);
    else out.add(m.target);
  }
  for (const h of highlights) out.add(h.target);
  for (const n of notes) out.add(n.target);
  return [...out];
}
