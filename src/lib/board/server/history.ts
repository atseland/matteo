/**
 * The board of a conversation as the client restores it after a reload: the drawn board as it stands and, for the
 * chat, what each step said (its sentence and the colours of the roles in it), by the message it belongs to. Only the
 * session user's own conversation is read (store.ts filters on it); secrets never leave the server.
 */
import type { BoardView } from "../content";
import type { BoardStep } from "../stream";
import { boardView } from "./state";
import { boardSteps, loadBoard } from "./store";

/** A step as the chat needs it after a reload: no operations (the board comes whole). */
export type StepSummary = Pick<BoardStep, "version" | "n" | "si" | "colours" | "overskrift" | "valg"> & { messageId: string | null };

export type BoardHistory = { version: number; view: BoardView; steps: StepSummary[] };

export function summarize(step: BoardStep & { messageId: string | null }): StepSummary {
  return {
    version: step.version,
    n: step.n,
    si: step.si,
    colours: step.colours,
    ...(step.overskrift ? { overskrift: step.overskrift } : {}),
    ...(step.valg ? { valg: step.valg } : {}),
    messageId: step.messageId,
  };
}

export async function boardHistory(userId: string, conversationId: string): Promise<BoardHistory> {
  const { board } = await loadBoard(userId, conversationId);
  const steps = await boardSteps(userId, conversationId);
  return {
    version: board.version,
    view: boardView(board),
    // A step above the board's version was dropped with its answer.
    steps: steps.filter((s) => s.version <= board.version).map(summarize),
  };
}
