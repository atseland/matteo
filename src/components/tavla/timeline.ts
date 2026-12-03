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

/** A piece of an answer's text and the step it goes with (null: said before the first step). */
export type Chunk = { text: string; version: number | null };

/**
 * An answer's text by the steps of that answer: the server says each step's sentence as its own paragraph just
 * before it sends the step, so the sentences are matched in order, each to the next step that says it, and a
 * sentence after a step goes with that step. A step whose sentence isn't in the text holds nothing back.
 */
export function chunksOf(text: string, steps: readonly Pick<BoardStep, "version" | "si">[]): Chunk[] {
  const said = [...steps].filter((s) => s.si.trim()).sort((a, b) => a.version - b.version);
  const chunks: Chunk[] = [];
  let next = 0;
  let owner: number | null = null;
  for (const paragraph of text.split(/\n{2,}/)) {
    const at = said.findIndex((s, i) => i >= next && s.si.trim() === paragraph.trim());
    if (at >= 0) {
      owner = said[at].version;
      next = at + 1;
    }
    const last = chunks.at(-1);
    if (last && last.version === owner) last.text = `${last.text}\n\n${paragraph}`;
    else chunks.push({ text: paragraph, version: owner });
  }
  return chunks;
}

/** What the chat shows while the board plays: everything before the first piece whose step isn't shown yet. */
export function shownChunks(chunks: readonly Chunk[], played: number): Chunk[] {
  const cut = chunks.findIndex((c) => c.version !== null && c.version > played);
  return cut < 0 ? [...chunks] : chunks.slice(0, cut);
}
