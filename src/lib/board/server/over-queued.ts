/**
 * The task's answer given right at a «Neste» stop, with the tutor's next sub-goals stored behind it: they were
 * scaffolding toward the answer the student has given, so they go. One step on top of the stored board takes it back
 * to the board at the stop with the answer in it, as a step that broke off is taken away (extension.ts, revert): the
 * fields, marks and gaps the queued steps made go, and what they replaced comes back. Stored like any step, so a
 * reload shows the same board.
 */
import { randomUUID } from "node:crypto";
import { applyOps, boardStepSchema, diffViews, type BoardStep } from "../stream";
import type { GapAnswer } from "./answer";
import { boardView, type BoardSecrets, type BoardState } from "./state";

export function answerOverQueued(
  latest: BoardState,
  answered: Pick<GapAnswer, "state" | "secrets" | "step">
): { state: BoardState; secrets: BoardSecrets; step: BoardStep } | null {
  const next: BoardState = structuredClone(answered.state);
  next.version = latest.version + 1;
  const from = boardView(latest);
  const to = boardView(next);
  const ops = diffViews(from, to);
  if (JSON.stringify(applyOps(from, ops)) !== JSON.stringify(to)) return null;
  // The answer's line glows, as with any answer in a gap.
  const glow = answered.step.ops.filter((op) => op.op === "uthev");
  const step: BoardStep = { id: randomUUID(), version: next.version, n: 1, si: "", colours: [], ops: [...ops, ...glow] };
  if (!boardStepSchema.safeParse(step).success) return null;
  return { state: next, secrets: answered.secrets, step };
}
