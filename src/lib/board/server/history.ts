/**
 * The board of a conversation as the client restores it after a reload: the drawn board as it stands and, for the
 * chat, what each step said (its sentence and the colours of the roles in it), by the message it belongs to. Only the
 * session user's own conversation is read (store.ts filters on it); secrets never leave the server.
 */
import type { BoardView } from "../content";
import type { BoardStep } from "../stream";
import { boardView } from "./state";
import { query } from "@/lib/db";
import { loadBoard } from "./store";

/** A step as the chat needs it after a reload: no operations (the board comes whole). */
export type StepSummary = Pick<BoardStep, "version" | "n" | "si" | "colours" | "overskrift" | "valg"> & { messageId: string | null };

/** `stepId`: the id of the step that made the board as it stands (what a pointing names), null for an empty board. */
export type BoardHistory = { version: number; view: BoardView; steps: StepSummary[]; stepId: string | null };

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

/** The most steps of an answer still being written that the board gives with itself (an answer has at most 24 lines). */
const OPEN_STEPS = 48;

/**
 * The board as it stands, and what the steps of an answer still being written said (they have no message yet). The
 * steps of saved answers come with their messages (stepsOfMessages), a page at a time.
 */
export async function boardHistory(userId: string, conversationId: string): Promise<BoardHistory> {
  const { board } = await loadBoard(userId, conversationId);
  const rows = await query<{ step: BoardStep }>(
    `SELECT s.step
     FROM board_steps s
     JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.message_id IS NULL AND s.version <= $3
     ORDER BY s.version DESC
     LIMIT $4`,
    [conversationId, userId, board.version, OPEN_STEPS]
  );
  const made = await query<{ id: string }>(
    `SELECT s.id FROM board_steps s JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.version = $3`,
    [conversationId, userId, board.version]
  );
  return {
    version: board.version,
    view: boardView(board),
    steps: rows.reverse().map((r) => summarize({ ...r.step, messageId: null })),
    stepId: made[0]?.id ?? null,
  };
}

/** What the steps of some messages said (a page of the chat), in a conversation the user owns; oldest first. */
export async function stepsOfMessages(userId: string, conversationId: string, messageIds: readonly string[]): Promise<StepSummary[]> {
  if (!messageIds.length) return [];
  const rows = await query<{ step: BoardStep; message_id: string }>(
    `SELECT s.step, s.message_id
     FROM board_steps s
     JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.message_id = ANY($3::uuid[])
     ORDER BY s.version`,
    [conversationId, userId, messageIds]
  );
  return rows.map((r) => summarize({ ...r.step, messageId: r.message_id }));
}
