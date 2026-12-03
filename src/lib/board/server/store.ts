/**
 * The board per conversation in Postgres (migration 016): board_states (the current board, and its secrets) and
 * board_steps (each step as sent). Authorization lives here: every query is limited to conversations the session
 * user owns, through a join on conversations.user_id, so another user's board can be neither read nor written.
 */
import { query, queryOne, withTransaction } from "@/lib/db";
import type { BoardStep } from "../stream";
import { emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

export type StoredBoard = { board: BoardState; secrets: BoardSecrets };

/** Where the extension keeps the board: Postgres in the app, memory in tests. */
export interface BoardStore {
  load(): Promise<StoredBoard>;
  /** Writes a step on top of `fromVersion`; false when the board moved on meanwhile (or the conversation is gone). */
  saveStep(input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; answerId: string; step: BoardStep }): Promise<boolean>;
}

/** The board of a conversation the user owns; an empty board when there is none yet (or it isn't theirs). */
export async function loadBoard(userId: string, conversationId: string): Promise<StoredBoard> {
  const row = await queryOne<{ state: BoardState; secrets: BoardSecrets; version: number }>(
    `SELECT b.state, b.secrets, b.version
     FROM board_states b
     JOIN conversations c ON c.id = b.conversation_id
     WHERE b.conversation_id = $1 AND c.user_id = $2 AND b.user_id = $2`,
    [conversationId, userId]
  );
  if (!row) return { board: emptyBoard(), secrets: emptySecrets() };
  return { board: { ...row.state, version: row.version }, secrets: { ...emptySecrets(), ...row.secrets } };
}

/**
 * Writes the board after a step and the step itself, in one transaction. The board is only written on top of the
 * version the step was built from, and only in a conversation the user owns.
 */
export async function saveBoardStep(
  userId: string,
  conversationId: string,
  input: { fromVersion: number; state: BoardState; secrets: BoardSecrets; answerId: string; step: BoardStep }
): Promise<boolean> {
  return withTransaction(async (client) => {
    const written = await client.query(
      `INSERT INTO board_states (conversation_id, user_id, version, state, secrets)
       SELECT c.id, c.user_id, $3, $4, $5 FROM conversations c WHERE c.id = $1 AND c.user_id = $2
       ON CONFLICT (conversation_id) DO UPDATE
         SET version = EXCLUDED.version, state = EXCLUDED.state, secrets = EXCLUDED.secrets, updated_at = now()
         WHERE board_states.version = $6 AND board_states.user_id = $2
       RETURNING version`,
      [conversationId, userId, input.state.version, JSON.stringify(input.state), JSON.stringify(input.secrets), input.fromVersion]
    );
    // Nothing was written: the board moved on, or the conversation isn't the user's.
    if (written.rowCount !== 1) return false;
    await client.query(
      `INSERT INTO board_steps (conversation_id, answer_id, n, version, step)
       SELECT c.id, $3, $4, $5, $6 FROM conversations c WHERE c.id = $1 AND c.user_id = $2`,
      [conversationId, userId, input.answerId, input.step.n, input.step.version, JSON.stringify(input.step)]
    );
    return true;
  });
}

/** Ties an answer's steps to the message it was saved as (both in a conversation the user owns). */
export async function attachBoardSteps(userId: string, conversationId: string, answerId: string, messageId: string): Promise<number> {
  const rows = await query<{ id: string }>(
    `UPDATE board_steps s SET message_id = $4
     FROM conversations c
     WHERE c.id = s.conversation_id AND c.user_id = $2 AND s.conversation_id = $1 AND s.answer_id = $3
       AND EXISTS (SELECT 1 FROM messages m WHERE m.id = $4 AND m.conversation_id = $1)
     RETURNING s.id`,
    [conversationId, userId, answerId, messageId]
  );
  return rows.length;
}

/** The steps of a conversation the user owns, oldest first (for replaying answers); limited to one message if given. */
export async function boardSteps(userId: string, conversationId: string, messageId?: string): Promise<(BoardStep & { messageId: string | null })[]> {
  const rows = await query<{ step: BoardStep; message_id: string | null }>(
    `SELECT s.step, s.message_id
     FROM board_steps s
     JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND ($3::uuid IS NULL OR s.message_id = $3)
     ORDER BY s.version`,
    [conversationId, userId, messageId ?? null]
  );
  return rows.map((r) => ({ ...r.step, messageId: r.message_id }));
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
