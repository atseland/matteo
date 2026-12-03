/**
 * Where a number line's points and intervals stand, as percentages along it, and the same in words. The numbers are
 * the CAS's; code only places them.
 */
import type { FieldView } from "@/lib/board/content";

export type NumberLineField = Extract<FieldView, { kind: "tallinje" }>;

/** An end of a stretch or a point: `at` in percent, and what is written under it. */
export type Mark = { at: number; open: boolean; label: string; x: number };
export type Stretch = { from: number; to: number; unboundedFrom: boolean; unboundedTo: boolean };

/** A number as LaTeX with a decimal comma: an end the board gave no label. */
const written = (x: number) => String(Number(x.toPrecision(6))).replace(".", "{,}");

type Interval = NumberLineField["intervals"][number];

/** Whether a stretch holds a number: inside it, or at an end that belongs to it. */
function holds(i: Interval, x: number): boolean {
  if (i.from === x) return !i.openFrom && (i.to !== x || !i.openTo);
  if (i.to === x) return !i.openTo;
  return (i.from === null || i.from < x) && (i.to === null || x < i.to);
}

export function numberLine(field: NumberLineField): { marks: Mark[]; stretches: Stretch[] } {
  const ends = field.intervals.flatMap((i) => [i.from, i.to]).filter((x): x is number => x !== null);
  const all = [...field.points.map((p) => p.x), ...ends];
  const lo = all.length ? Math.min(...all) : 0;
  const hi = all.length ? Math.max(...all) : 0;
  const pad = Math.max((hi - lo) * 0.3, 1);
  const at = (x: number) => ((x - (lo - pad)) / (hi - lo + 2 * pad)) * 100;

  const filledPoint = (x: number) => field.points.some((p) => p.x === x && !p.open);
  const marks = new Map<number, Mark>();
  // Where a stretch ends, the dot says whether the number is in the set: in any of the stretches, or a filled point.
  for (const x of ends) marks.set(x, { x, at: at(x), open: !(field.intervals.some((i) => holds(i, x)) || filledPoint(x)), label: written(x) });
  for (const p of field.points) {
    const end = marks.get(p.x);
    // A point's own label (√2, not 1,41421) wins over an end's number.
    marks.set(p.x, end ? { ...end, label: p.label } : { x: p.x, at: at(p.x), open: !filledPoint(p.x), label: p.label });
  }

  const stretches = field.intervals.map((i) => ({
    from: i.from === null ? 0 : at(i.from),
    to: i.to === null ? 100 : at(i.to),
    unboundedFrom: i.from === null,
    unboundedTo: i.to === null,
  }));
  return { marks: [...marks.values()].sort((a, b) => a.x - b.x), stretches };
}

/** The line read aloud: each stretch with its ends, then the points that stand alone. LaTeX pieces for the numbers. */
export function numberLineWords(field: NumberLineField): { text: string; latex?: string }[][] {
  const { marks } = numberLine(field);
  const label = (x: number) => marks.find((m) => m.x === x)?.label ?? written(x);
  const end = (open: boolean) => (open ? "ikke med" : "med");
  const used = new Set<number>();
  const sentences = field.intervals.map((i) => {
    const parts: { text: string; latex?: string }[] = [{ text: "Intervall fra " }];
    if (i.from === null) parts.push({ text: "minus uendelig" });
    else {
      used.add(i.from);
      parts.push({ text: "", latex: label(i.from) }, { text: ` (${end(i.openFrom)})` });
    }
    parts.push({ text: " til " });
    if (i.to === null) parts.push({ text: "uendelig" });
    else {
      used.add(i.to);
      parts.push({ text: "", latex: label(i.to) }, { text: ` (${end(i.openTo)})` });
    }
    parts.push({ text: "." });
    return parts;
  });
  for (const p of field.points.filter((p) => !used.has(p.x))) {
    sentences.push([{ text: "Punkt i " }, { text: "", latex: p.label }, { text: p.open ? " (åpent)." : " (fylt)." }]);
  }
  return sentences;
}
