/**
 * The player's timing and the chat in step with it, as pure functions. A step lasts until its motion is done and its
 * sentence has been in view long enough to read (at least 900 ms, 35 ms per character), then a calm 700 ms before
 * the next. A new sub-goal (a step with `overskrift` after the first of an answer) waits for «Neste» or an answer.
 */
import type { BoardStep } from "@/lib/board/stream";

export const STEP_GAP_MS = 700;
export const ENTER_MS = 700;
export const STAGGER_MS = 140;
export const TERM_MS = 250;
export const GLOW_MS = 2400;
/** With reduced motion, the stops of a sweep come one after the other with this long between them. */
export const STOP_MS = 900;

export const readMs = (sentence: string) => Math.max(900, 35 * sentence.length);

/** A step's sentence as the chat matches it: the text the server said for it. */
const sentenceOf = (s: Pick<BoardStep, "si">) => s.si.trim();

/** The motion of one step, in ms: entrances (staggered), glows, sweeps, glides and pauses, in order of the ops. */
export function motionMs(step: Pick<BoardStep, "ops">, reduced: boolean): number {
  let entrances = 0;
  let timed = 0;
  let glow = 0;
  for (const op of step.ops) {
    if (op.op === "felt" || op.op === "merke") entrances += Math.max(1, Object.keys(op.enter ?? {}).length);
    else if (op.op === "uthev") glow = GLOW_MS;
    else if (op.op === "animer") timed += reduced ? STOP_MS * ((op.stops?.length ?? 0) + 1) : op.seconds * 1000;
    else if (op.op === "flytt") timed += reduced ? STOP_MS : op.seconds * 1000;
    else if (op.op === "vent") timed += op.seconds * 1000;
  }
  const enter = entrances ? (reduced ? 0 : ENTER_MS + STAGGER_MS * (entrances - 1)) : 0;
  return Math.max(enter + timed, glow);
}

/** How long a step holds the board before the next may start (not counting the gap between steps). */
export function stepMs(step: Pick<BoardStep, "ops" | "si">, reduced: boolean): number {
  return Math.max(motionMs(step, reduced), step.si.trim() ? readMs(step.si) : 0);
}

/** Whether the player stops for «Neste» before this step: a new sub-goal that isn't where an answer starts. */
export const stopsBefore = (step: Pick<BoardStep, "n" | "overskrift">) => step.n > 1 && Boolean(step.overskrift);

/**
 * The part of an answer's text the chat shows while the board plays: everything before the sentence of the first
 * step not yet played. The server says each step's sentence as its own paragraph, just before it sends the step, and
 * a sentence after a step belongs after it, so cutting at the first pending sentence keeps chat and board in step.
 */
export function shownText(text: string, pending: readonly Pick<BoardStep, "si">[]): string {
  const first = pending.find((s) => sentenceOf(s));
  if (!first) return text;
  const paragraphs = text.split(/\n{2,}/);
  const at = paragraphs.findIndex((p) => p.trim() === sentenceOf(first));
  if (at < 0) return text;
  return paragraphs.slice(0, at).join("\n\n");
}

/** The colours of the maths in the steps' sentences, by the LaTeX as written ($u'$ → "u'"): the board's role slots. */
export function colourMap(steps: readonly Pick<BoardStep, "colours">[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of steps) for (const c of s.colours) map.set(c.math.trim(), c.slot);
  return map;
}
