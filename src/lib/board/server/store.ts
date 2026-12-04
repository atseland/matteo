/**
 * The board per conversation in Postgres (migration 016): board_states (the current board, and its secrets) and
 * board_steps (each step as sent). Authorization lives here: every query is limited to conversations the session
 * user owns, through a join on conversations.user_id, so another user's board can be neither read nor written.
 */
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { storable } from "@/lib/validation";
import type { BoardStep } from "../stream";
import { emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

export type StoredBoard = { board: BoardState; secrets: BoardSecrets };

/** Where the extension keeps the board: Postgres in the app, memory in tests. */
export interface BoardStore {
  load(): Promise<StoredBoard>;
  /** Writes a step on top of `fromVersion`; false when the board moved on meanwhile (or the conversation is gone). */
  saveStep(input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; answerId: string; step: BoardStep }): Promise<boolean>;
}

/**
 * The board of a conversation the user owns; an empty board when there is none yet (or it isn't theirs).
 *
 * An answer whose worker died after drawing steps leaves steps without a message. Once that answer no longer holds
 * the conversation's reservation, its steps are dropped here and the board goes back to the last step kept (or is
 * emptied), so the board never holds steps the conversation can't replay.
 */
export async function loadBoard(userId: string, conversationId: string): Promise<StoredBoard> {
  const row = await withTransaction(async (client) => {
    const current = await client.query<{ state: BoardState; secrets: BoardSecrets; version: number }>(
      `SELECT b.state, b.secrets, b.version
       FROM board_states b
       JOIN conversations c ON c.id = b.conversation_id
       WHERE b.conversation_id = $1 AND c.user_id = $2 AND b.user_id = $2
       FOR UPDATE OF b`,
      [conversationId, userId]
    );
    if (!current.rowCount) return null;
    const lost = await client.query(
      `DELETE FROM board_steps s
       USING conversations c
       WHERE c.id = s.conversation_id AND c.user_id = $2 AND s.conversation_id = $1 AND s.message_id IS NULL
         AND NOT (c.answer_request_id IS NOT DISTINCT FROM s.answer_id AND c.answer_expires_at > now())`,
      [conversationId, userId]
    );
    if (!lost.rowCount) return current.rows[0];
    const kept = await client.query<{ state: BoardState; secrets: BoardSecrets; version: number }>(
      `SELECT s.state, s.secrets, s.version
       FROM board_steps s
       JOIN conversations c ON c.id = s.conversation_id
       WHERE s.conversation_id = $1 AND c.user_id = $2
       ORDER BY s.version DESC LIMIT 1`,
      [conversationId, userId]
    );
    const last = kept.rows[0];
    if (!last) {
      await client.query(`DELETE FROM board_states WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId]);
      return null;
    }
    await client.query(
      `UPDATE board_states SET state = $3, secrets = $4, version = $5, updated_at = now() WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId, JSON.stringify(last.state), JSON.stringify(last.secrets), last.version]
    );
    return last;
  });
  if (!row) return { board: emptyBoard(), secrets: emptySecrets() };
  return { board: { ...row.state, version: row.version }, secrets: { ...emptySecrets(), ...row.secrets } };
}

/**
 * The id of the step that made the board of a conversation the user owns at `version`, null when there is none. A
 * version can be used again (the steps of a lost answer are dropped), a step's id never is.
 */
export async function stepIdAt(userId: string, conversationId: string, version: number): Promise<string | null> {
  const rows = await query<{ id: string }>(
    `SELECT s.id FROM board_steps s JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.version = $3`,
    [conversationId, userId, version]
  );
  return rows[0]?.id ?? null;
}

/**
 * The board as it was at a «Neste» stop, when the steps stored after the step `stepId` are its own answer's next parts
 * starting with a stop (a part with a heading), and nothing else: what a page waiting at that stop hasn't shown yet.
 * Null otherwise, or when the step isn't in a conversation the user owns. `queued`: the versions behind the stop.
 */
export async function boardAtStop(
  userId: string,
  conversationId: string,
  stepId: string
): Promise<(StoredBoard & { queued: { from: number; to: number } }) | null> {
  const rows = await query<{ id: string; version: number; answer_id: string; n: number; heading: string | null; state: BoardState; secrets: BoardSecrets }>(
    `SELECT s.id, s.version, s.answer_id, s.n, s.step->>'overskrift' AS heading, s.state, s.secrets
     FROM board_steps s JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2
       AND s.version >= (SELECT version FROM board_steps WHERE id = $3 AND conversation_id = $1)
     ORDER BY s.version`,
    [conversationId, userId, stepId]
  );
  const [at, ...behind] = rows;
  if (!at || at.id !== stepId || !behind.length) return null;
  if (behind.some((s) => s.answer_id !== at.answer_id) || !(behind[0].n > 1 && behind[0].heading)) return null;
  return {
    board: { ...at.state, version: at.version },
    secrets: { ...emptySecrets(), ...at.secrets },
    queued: { from: behind[0].version, to: behind.at(-1)!.version },
  };
}

/**
 * Ties an answer's steps to its message, inside the transaction that saves the message (insertMessage): only steps
 * in a conversation the session user owns, and only to a message in that conversation. Returns how many.
 */
export async function attachAnswerSteps(client: PoolClient, userId: string, conversationId: string, answerId: string, messageId: string): Promise<number> {
  const res = await client.query(
    `UPDATE board_steps s SET message_id = $4
     FROM conversations c
     WHERE c.id = s.conversation_id AND c.user_id = $2 AND s.conversation_id = $1 AND s.answer_id = $3
       AND s.message_id IS NULL
       AND EXISTS (SELECT 1 FROM messages m WHERE m.id = $4 AND m.conversation_id = $1)`,
    [conversationId, userId, answerId, messageId]
  );
  return res.rowCount ?? 0;
}

/**
 * Writes the board after a step and the step itself, in one transaction, before the step is shown. The board is only
 * written while the answer still holds the conversation's reservation (`answerId` is its request id; the row is
 * locked, so a takeover waits), on top of the version the step was built from, and only in a conversation the user
 * owns. The steps are tied to the answer's message when it is saved, in the same transaction as the message
 * (insertMessage with `boardAnswer`).
 */
export async function saveBoardStep(
  userId: string,
  conversationId: string,
  input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; answerId: string; step: BoardStep }
): Promise<boolean> {
  return withTransaction(async (client) => {
    const held = await client.query(
      `SELECT 1 FROM conversations
       WHERE id = $1 AND user_id = $2 AND answer_request_id = $3 AND answer_expires_at > now()
       FOR UPDATE`,
      [conversationId, userId, input.answerId]
    );
    if (!held.rowCount) return false;
    return writeBoardStep(client, userId, conversationId, input, null);
  });
}

/** The board moved on (or isn't the user's) since the step was built: nothing of it was written. */
export class BoardMovedError extends Error {
  constructor() {
    super("the board moved on");
  }
}

/** A step of code's own, written with the student's message (insertMessage `boardStep`): one transaction for both. */
export type MessageBoardStep = { fromVersion: number; state: BoardState; secrets: BoardSecrets; step: BoardStep };

/**
 * Writes the board after a step and the step, inside a transaction that already holds the answer's reservation
 * (the conversation row is locked): on top of `fromVersion` only, in a conversation the user owns. With `messageId`
 * the step is tied to that message at once (a code step with the student's message), so no failed answer drops it.
 * Every string is made storable as a message's are (no NUL, no half characters), so a stray character never fails it.
 */
export async function writeBoardStep(
  client: PoolClient,
  userId: string,
  conversationId: string,
  input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; answerId: string; step: BoardStep },
  messageId: string | null
): Promise<boolean> {
  const written = await client.query(
    `INSERT INTO board_states (conversation_id, user_id, version, state, secrets)
     SELECT c.id, c.user_id, $3, $4, $5 FROM conversations c WHERE c.id = $1 AND c.user_id = $2
     ON CONFLICT (conversation_id) DO UPDATE
       SET version = EXCLUDED.version, state = EXCLUDED.state, secrets = EXCLUDED.secrets, updated_at = now()
       WHERE board_states.version = $6 AND board_states.user_id = $2
     RETURNING version`,
    [conversationId, userId, input.state.version, JSON.stringify(storable(input.state)), JSON.stringify(storable(input.secrets)), input.fromVersion]
  );
  // Nothing was written: the board moved on, or the conversation isn't the user's.
  if (written.rowCount !== 1) return false;
  await client.query(
    `INSERT INTO board_steps (id, conversation_id, answer_id, n, version, step, state, secrets, message_id)
     SELECT coalesce($10::uuid, gen_random_uuid()), c.id, $3, $4, $5, $6, $7, $8, $9 FROM conversations c WHERE c.id = $1 AND c.user_id = $2`,
    [
      conversationId,
      userId,
      input.answerId,
      input.step.n,
      input.step.version,
      JSON.stringify(storable(input.step)),
      JSON.stringify(storable(input.state)),
      JSON.stringify(storable(input.secrets)),
      messageId,
      input.step.id ?? null,
    ]
  );
  return true;
}

/**
 * The steps of a conversation the user owns, oldest first (for replaying answers); limited to one message if given,
 * and to the newest `limit` steps.
 */
export async function boardSteps(
  userId: string,
  conversationId: string,
  messageId?: string,
  limit?: number
): Promise<(BoardStep & { messageId: string | null })[]> {
  const rows = await query<{ id: string; step: BoardStep; message_id: string | null }>(
    `SELECT s.id, s.step, s.message_id
     FROM board_steps s
     JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND ($3::uuid IS NULL OR s.message_id = $3)
     ORDER BY s.version DESC
     LIMIT $4`,
    [conversationId, userId, messageId ?? null, limit ?? null]
  );
  return rows.reverse().map((r) => ({ ...r.step, id: r.id, messageId: r.message_id }));
}

/** The store for one conversation of one user. */
export function postgresBoardStore(userId: string, conversationId: string): BoardStore {
  return {
    load: () => loadBoard(userId, conversationId),
    saveStep: (input) => saveBoardStep(userId, conversationId, input),
  };
}

/** A store in memory, for tests and scripts. */
export function memoryBoardStore(initial?: StoredBoard): BoardStore & { steps: BoardStep[]; current: StoredBoard } {
  const store = {
    current: initial ?? { board: emptyBoard(), secrets: emptySecrets() },
    steps: [] as BoardStep[],
    async load() {
      return structuredClone(store.current);
    },
    async saveStep(input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; step: BoardStep }) {
      if (store.current.board.version !== input.fromVersion) return false;
      store.current = structuredClone({ board: input.state, secrets: input.secrets });
      store.steps.push(input.step);
      return true;
    },
  };
  return store;
}
