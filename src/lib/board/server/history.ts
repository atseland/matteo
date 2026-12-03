/**
 * The board of a conversation as the client restores it after a reload: the drawn board as it stands and, for the
 * chat, what each step said (its sentence and the colours of the roles in it), by the message it belongs to. Only the
 * session user's own conversation is read (store.ts filters on it); secrets never leave the server.
 */
import type { BoardView } from "../content";
import type { BoardStep } from "../stream";
import { boardView, type BoardState } from "./state";
import { query } from "@/lib/db";
import { loadBoard } from "./store";

/** A step as the chat needs it after a reload: no operations (the board comes whole). */
/** What a step said, by its version; `part`: which part of its step it is, when the step was shown in parts. */
export type StepSummary = Pick<BoardStep, "version" | "n" | "part" | "si" | "colours" | "overskrift" | "valg"> & { messageId: string | null };

/**
 * Where the last answer waits for «Neste»: the board as it stood before its first new sub-goal (`from`, the step that
 * made it, `stepId`), and the steps from that sub-goal on, whole, so a reload stops there again and plays on after
 * «Neste». Only while the student hasn't written since that answer.
 */
export type BoardResume = { from: number; view: BoardView; stepId: string; steps: BoardStep[] };

/** `stepId`: the id of the step that made the board as it stands (what a pointing names), null for an empty board. */
export type BoardHistory = { version: number; view: BoardView; steps: StepSummary[]; stepId: string | null; resume?: BoardResume | null };

export function summarize(step: BoardStep & { messageId: string | null }): StepSummary {
  return {
    version: step.version,
    n: step.n,
    ...(step.part ? { part: step.part } : {}),
    si: step.si,
    colours: step.colours,
    ...(step.overskrift ? { overskrift: step.overskrift } : {}),
    ...(step.valg ? { valg: step.valg } : {}),
    messageId: step.messageId,
  };
}

/**
 * The most steps of an answer still being written that the board gives with itself: an answer has at most four steps
 * of at most ten actions, and a step written as it streams is stored in parts.
 */
const OPEN_STEPS = 64;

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
    resume: await resumeAt(userId, conversationId, board.version),
  };
}

/** The stop the last answer waits at, if the student hasn't written since (see BoardResume); null otherwise. */
async function resumeAt(userId: string, conversationId: string, version: number): Promise<BoardResume | null> {
  if (version < 2) return null;
  // The last answer's steps (by its answer id), with whether a message of the student's came after them.
  const rows = await query<{ id: string; version: number; step: BoardStep; state: BoardState; answered: boolean }>(
    `WITH last AS (
       SELECT s.answer_id, s.message_id FROM board_steps s JOIN conversations c ON c.id = s.conversation_id
       WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.version = $3
     )
     SELECT s.id, s.version, s.step, s.state,
       EXISTS (
         SELECT 1 FROM messages m, messages a
         WHERE a.id = (SELECT message_id FROM last) AND m.conversation_id = $1 AND m.role = 'user' AND m.created_at > a.created_at
       ) AS answered
     FROM board_steps s JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.answer_id = (SELECT answer_id FROM last) AND s.version <= $3
     ORDER BY s.version
     LIMIT $4`,
    [conversationId, userId, version, OPEN_STEPS]
  );
  if (!rows.length || rows[0].answered) return null;
  const at = rows.findIndex((r) => r.step.n > 1 && Boolean(r.step.overskrift));
  if (at < 1) return null;
  const before = rows[at - 1];
  return {
    from: before.version,
    view: boardView({ ...before.state, version: before.version }),
    stepId: before.id,
    steps: rows.slice(at).map((r) => ({ ...r.step, id: r.id })),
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
