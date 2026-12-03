/**
 * Whether a range can be drawn as an axis: both ends finite, the start below the end, not beyond ±1e6, and wide
 * enough for its magnitude that tick values are distinct numbers. A range like [1e15, 1e15 + 1] has no room for ticks
 * in double precision, so it is turned away when a graph is made, and an old saved one is shown as text instead.
 */
export const MAX_COORDINATE = 1e6;

export function plottable([lo, hi]: readonly [number, number]): boolean {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) return false;
  if (Math.abs(lo) > MAX_COORDINATE || Math.abs(hi) > MAX_COORDINATE) return false;
  return hi - lo >= Math.max(Math.abs(lo), Math.abs(hi), 1) * 1e-6;
}

/** At most this many ticks along an axis, whatever the range. */
const MAX_TICKS = 50;

/** About `count` round tick values across a range: 1, 2 or 5 times a power of ten apart. Empty for a range that can't be drawn. */
export function ticks(lo: number, hi: number, count = 6): number[] {
  if (!plottable([lo, hi])) return [];
  const raw = (hi - lo) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const first = Math.ceil(lo / step);
  const out: number[] = [];
  // Counted by index, not by adding the step, so a step too small to change the value can never loop forever.
  for (let k = 0; k < MAX_TICKS; k++) {
    const v = (first + k) * step;
    if (v > hi + step * 1e-9) break;
    out.push(Number(v.toPrecision(10)));
  }
  return out;
}
