import { writePracticeTasks, type StoredPracticeTask } from "@/lib/board/server/practice/store";
import { attachAnswerSteps, BoardMovedError, writeBoardStep, type MessageBoardStep } from "@/lib/board/server/store";
import { query, queryOne, withTransaction } from "@/lib/db";
import { envInt } from "@/lib/env";
import type { Board, Figure, MessageUi, PracticeChoice, PracticeOfferUi } from "@/lib/ui-types";
import { storable, storableText } from "@/lib/validation";

/**
 * Data access for conversations and messages. Every function takes the
 * authenticated user's id and filters on it, which is how access control is
 * enforced now that there is no Supabase RLS.
 */

export type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

/** Content an answer was grounded in: a unit of an NDLA page or an exam (see src/lib/rag/retrieve.ts). */
export type MessageSource = {
  id: string;
  /** "Kjerneregelen › Eksempel 1" */
  title: string;
  /** "teori", "eksempel", "oppgave" or "eksamensoppgave". */
  kind: string;
  /** The page on NDLA, when the unit has one. */
  url: string | null;
};

export type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: MessageSource[];
  image_id: string | null;
  model: string | null;
  /** CAS calls the tutor made while writing this answer. */
  cas_calls: number;
  /** Graphs and videos in the answer, or what the student pointed at. */
  ui: MessageUi[];
  created_at: string;
};

export const DEFAULT_TITLE = "Ny samtale";

/** The most conversations the list holds: the newest ones. Older ones stay in the database. */
export const MAX_CONVERSATIONS = 200;

/** The most messages one request returns; also the default. */
export const MAX_MESSAGES_PER_PAGE = 200;

/**
 * The user's conversations, newest first: one page of `MAX_CONVERSATIONS`, or the page after the conversation
 * `before` (its id, which must be the user's own). `hasMore` says there are older ones.
 */
export async function listConversations(userId: string, { before }: { before?: string } = {}) {
  const rows = await query<Conversation>(
    `SELECT id, title, created_at, updated_at FROM conversations
     WHERE user_id = $1
       AND ($3::uuid IS NULL OR (updated_at, id) < (
         SELECT b.updated_at, b.id FROM conversations b WHERE b.id = $3 AND b.user_id = $1))
     ORDER BY updated_at DESC, id DESC LIMIT $2`,
    [userId, MAX_CONVERSATIONS + 1, before ?? null]
  );
  return { conversations: rows.slice(0, MAX_CONVERSATIONS), hasMore: rows.length > MAX_CONVERSATIONS };
}

/** A conversation the user owns, and whether an unexpired answer reservation is held on it. */
export type OwnedConversation = Conversation & { answering: boolean };

export function getConversation(userId: string, conversationId: string) {
  return queryOne<OwnedConversation>(
    `SELECT id, title, created_at, updated_at,
            (answer_request_id IS NOT NULL AND answer_expires_at > now()) AS answering
     FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
}

export async function createConversation(userId: string) {
  const row = await queryOne<Conversation>(
    `INSERT INTO conversations (user_id) VALUES ($1)
     RETURNING id, title, created_at, updated_at`,
    [userId]
  );
  return row!;
}

/**
 * A conversation to start in: the user's most recent one without messages,
 * moved to the top of the list, or a new one. Pressing "Ny samtale" again
 * then doesn't pile up empty conversations.
 */
export async function startConversation(userId: string) {
  const reused = await queryOne<Conversation>(
    `UPDATE conversations SET updated_at = now()
     WHERE id = (
       SELECT c.id FROM conversations c
       WHERE c.user_id = $1
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
       ORDER BY c.updated_at DESC LIMIT 1
     ) AND user_id = $1
     RETURNING id, title, created_at, updated_at`,
    [userId]
  );
  return reused ?? createConversation(userId);
}

export const MAX_TITLE_LENGTH = 100;

/** Rename a conversation the user owns. Returns false when there is none. */
export async function renameConversation(userId: string, conversationId: string, title: string) {
  const rows = await query<{ id: string }>(
    "UPDATE conversations SET title = $3 WHERE id = $1 AND user_id = $2 RETURNING id",
    [conversationId, userId, title]
  );
  return rows.length > 0;
}

/**
 * Delete a conversation and the images attached to its messages (students'
 * photos shouldn't outlive the conversation). Messages cascade.
 * A conversation with a live answer reservation is not deleted ("busy"): the reservation lives on its row, and the
 * answer being written must keep counting against the limits until it has ended. The row lock makes this atomic with
 * reserveAnswer.
 */
export async function deleteConversation(
  userId: string,
  conversationId: string
): Promise<"deleted" | "not_found" | "busy"> {
  return withTransaction<"deleted" | "not_found" | "busy">(async (client) => {
    const owned = await client.query<{ busy: boolean }>(
      `SELECT (${LIVE}) AS busy FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [conversationId, userId]
    );
    if (owned.rowCount === 0) return "not_found";
    if (owned.rows[0].busy) return "busy";
    const { rows } = await client.query<{ image_id: string }>(
      `SELECT m.image_id FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.id = $1 AND c.user_id = $2 AND m.image_id IS NOT NULL`,
      [conversationId, userId]
    );
    await client.query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [conversationId, userId]);
    if (rows.length > 0) {
      await client.query("DELETE FROM images WHERE user_id = $1 AND id = ANY($2::uuid[])", [
        userId,
        rows.map((r) => r.image_id),
      ]);
    }
    return "deleted";
  });
}

/** Set the title from the first user message, if it still has the default. Only for a conversation the user owns. */
export async function setTitleIfDefault(userId: string, conversationId: string, text: string) {
  const title = text.length > 50 ? `${text.slice(0, 50)}...` : text;
  await query(
    "UPDATE conversations SET title = $3 WHERE id = $1 AND user_id = $2 AND title = $4",
    [conversationId, userId, title, DEFAULT_TITLE]
  );
}

/** Move a conversation the user owns to the top of the list. */
export async function touchConversation(userId: string, conversationId: string) {
  await query("UPDATE conversations SET updated_at = now() WHERE id = $1 AND user_id = $2", [
    conversationId,
    userId,
  ]);
}

/**
 * Messages for a conversation the user owns, oldest first: the newest `limit` of them, or the newest `limit` before
 * the message `before` (to page back). `hasMore` says there are older ones.
 */
export async function listMessages(
  userId: string,
  conversationId: string,
  { limit = MAX_MESSAGES_PER_PAGE, before }: { limit?: number; before?: string } = {}
) {
  const size = Math.min(MAX_MESSAGES_PER_PAGE, Math.max(1, Math.trunc(limit)));
  const rows = await query<StoredMessage>(
    `SELECT m.id, m.role, m.content, m.sources, m.image_id, m.model, m.cas_calls, m.ui, m.created_at
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.conversation_id = $1 AND c.user_id = $2
       AND ($3::uuid IS NULL OR (m.created_at, m.id) < (
         SELECT b.created_at, b.id FROM messages b WHERE b.id = $3 AND b.conversation_id = $1))
     ORDER BY m.created_at DESC, m.id DESC LIMIT $4`,
    [conversationId, userId, before ?? null, size + 1]
  );
  return { messages: rows.slice(0, size).reverse(), hasMore: rows.length > size };
}

/**
 * A board the tutor wrote in a conversation the user owns, by its id; null when there is none (another user's board
 * included). The newest copy, should an id ever repeat.
 */
export async function findBoard(userId: string, conversationId: string, boardId: string) {
  const row = await queryOne<{ board: Board }>(
    `SELECT item AS board
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     CROSS JOIN LATERAL jsonb_array_elements(m.ui) AS item
     WHERE m.conversation_id = $1 AND c.user_id = $2 AND m.role = 'assistant'
       AND item->>'kind' = 'board' AND item->>'id' = $3
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    [conversationId, userId, boardId]
  );
  return row?.board ?? null;
}

/**
 * A graph in an answer of a conversation the user owns, by its id and, when given, the answer it is in; null when there
 * is none (another user's graph included). Without a message, the newest graph with the id.
 */
export async function findFigure(userId: string, conversationId: string, figureId: string, messageId?: string) {
  const row = await queryOne<{ figure: Figure; message: string }>(
    `SELECT item AS figure, m.id AS message
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     CROSS JOIN LATERAL jsonb_array_elements(m.ui) AS item
     WHERE m.conversation_id = $1 AND c.user_id = $2 AND m.role = 'assistant'
       AND item->>'kind' = 'figure' AND item->>'id' = $3 AND ($4::uuid IS NULL OR m.id = $4)
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    [conversationId, userId, figureId, messageId ?? null]
  );
  return row ?? null;
}

/** The most recent `limit` messages of a conversation the user owns, returned oldest first. */
export async function recentMessages(userId: string, conversationId: string, limit: number) {
  const rows = await query<StoredMessage>(
    `SELECT m.id, m.role, m.content, m.sources, m.image_id, m.model, m.cas_calls, m.ui, m.created_at
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.conversation_id = $1 AND c.user_id = $2
     ORDER BY m.created_at DESC, m.id DESC LIMIT $3`,
    [conversationId, userId, limit]
  );
  return rows.reverse();
}

/**
 * Save a message in a conversation the user owns. Returns its id, or null when nothing was written because the
 * conversation isn't the user's (or is gone).
 */
export async function insertMessage(
  userId: string,
  message: {
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    sources?: MessageSource[];
    imageId?: string | null;
    model?: string | null;
    casCalls?: number;
    ui?: MessageUi[];
    /**
     * The request id of the answer reservation the writer holds. When given, the message is only written while that
     * reservation is the conversation's current, unexpired one, so a worker that ran past its deadline (and whose
     * conversation has been taken over) can't write.
     */
    reservedBy?: string;
    /**
     * The answer drew on the board (src/lib/board/server/store.ts): its steps, stored under the reservation's request
     * id, are tied to this message in the same transaction. Needs `reservedBy`.
     */
    boardAnswer?: boolean;
    /**
     * A code step on the board v2 (an answer in a gap), written with this message in one transaction and tied to it,
     * so the step stands whatever happens to the answer after it. Needs `reservedBy`. Throws BoardMovedError, and
     * writes nothing, when the board moved on since the step was built.
     */
    boardStep?: MessageBoardStep;
    /**
     * «Prøv en lignende» in this answer (board v2): the offer (in `ui`) and the tasks code made for it, written in the
     * same transaction only while the answer wasn't stopped and the board is still the version the offer was made for;
     * otherwise the offer is left out of `ui` and nothing of it is kept. Needs `reservedBy`.
     */
    practice?: { offer: PracticeOfferUi; tasks: Partial<Record<PracticeChoice, StoredPracticeTask>> };
  }
) {
  // Model and client text can hold NUL or half a character, which Postgres turns away; never let that lose an answer.
  const params = [
    message.conversationId,
    userId,
    message.role,
    storableText(message.content),
    JSON.stringify(storable(message.sources ?? [])),
    message.imageId ?? null,
    message.model ?? null,
    message.casCalls ?? 0,
    JSON.stringify(storable(message.ui ?? [])),
  ];
  const insert = `INSERT INTO messages (conversation_id, role, content, sources, image_id, model, cas_calls, ui)
     SELECT c.id, $3, $4, $5, $6, $7, $8, $9 FROM conversations c WHERE c.id = $1 AND c.user_id = $2
     RETURNING id`;
  if ((message.boardStep || message.practice) && !message.reservedBy) throw new Error("a board step needs the answer's reservation");
  if (!message.reservedBy) return (await queryOne<{ id: string }>(insert, params))?.id ?? null;

  // With a reservation: lock the conversation row and check the reservation in the same transaction as the insert.
  // A takeover (reserveAnswer's UPDATE) waits for the lock, so a worker that has lost the reservation can't write
  // in between the check and the insert.
  return withTransaction(async (client) => {
    const held = await client.query<{ answer_stopped: boolean }>(
      `SELECT answer_stopped FROM conversations
       WHERE id = $1 AND user_id = $2 AND answer_request_id = $3 AND answer_expires_at > now()
       FOR UPDATE`,
      [message.conversationId, userId, message.reservedBy]
    );
    if (!held.rowCount) return null;
    const practice = message.practice;
    let offered = false;
    if (practice) {
      const board = await client.query<{ version: number }>(
        "SELECT version FROM board_states WHERE conversation_id = $1 AND user_id = $2",
        [message.conversationId, userId]
      );
      offered = !held.rows[0].answer_stopped && (board.rows[0]?.version ?? 0) === practice.offer.version;
      // Stopped, or the board moved on: the answer is saved without the offer.
      if (!offered) params[8] = JSON.stringify(storable((message.ui ?? []).filter((u) => u !== practice.offer)));
    }
    const { rows } = await client.query<{ id: string }>(insert, params);
    const id = rows[0]?.id ?? null;
    if (id && practice && offered) {
      await writePracticeTasks(client, userId, message.conversationId, practice.offer.id, practice.offer.version, practice.tasks);
    }
    if (id && message.boardStep) {
      const written = await writeBoardStep(client, userId, message.conversationId, { ...message.boardStep, answerId: message.reservedBy! }, id);
      // Thrown, so the message is rolled back with it.
      if (!written) throw new BoardMovedError();
    }
    if (id && message.boardAnswer) await attachAnswerSteps(client, userId, message.conversationId, message.reservedBy!, id);
    return id;
  });
}

/**
 * The request that holds the reservation is about to start the turn: true if the reservation is still its own and
 * unexpired, and nobody has stopped it before it started. False means the answer must not start: the caller
 * releases and ends the request.
 */
export async function startAnswer(userId: string, conversationId: string, requestId: string) {
  const rows = await query<{ id: string }>(
    `SELECT id FROM conversations
     WHERE id = $1 AND user_id = $2 AND answer_request_id = $3 AND answer_expires_at > now() AND NOT answer_stopped`,
    [conversationId, userId, requestId]
  );
  return rows.length > 0;
}

/**
 * The student pressed stop. A running turn is aborted through turns.ts; one that hasn't started yet can't be, so the
 * stop is written to the live reservation, and startAnswer refuses to start it.
 */
export async function markAnswerStopped(userId: string, conversationId: string) {
  await query(
    `UPDATE conversations SET answer_stopped = true
     WHERE id = $1 AND user_id = $2 AND answer_request_id IS NOT NULL AND answer_expires_at > now()`,
    [conversationId, userId]
  );
}

/** An uploaded image's type, if it is the user's: checked before an answer is reserved, so the bytes load after. */
export function getImageMeta(userId: string, imageId: string) {
  return queryOne<{ id: string; mime_type: string }>(
    "SELECT id, mime_type FROM images WHERE id = $1 AND user_id = $2",
    [imageId, userId]
  );
}

/** Whether a conversation the user owns already has a message with this photo. */
export async function hasImageMessage(userId: string, conversationId: string, imageId: string) {
  const row = await queryOne(
    `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.id = $1 AND c.user_id = $2 AND m.image_id = $3 LIMIT 1`,
    [conversationId, userId, imageId]
  );
  return Boolean(row);
}

/** Limits on answers being written at once, counted from the live reservations in the database. */
export type AnswerLimits = {
  /** How long a reservation lasts if it isn't released (the server died). */
  ttlMs: number;
  perUser: number;
  everyone: number;
};

/** The whole answer's deadline (see startTurn); a reservation outlasts it, so the work has stopped before it ends. */
export function answerTimeoutMs() {
  return envInt("TUTOR_ANSWER_TIMEOUT_MS", 4 * 60_000, { min: 5_000 });
}

export function answerLimits(): AnswerLimits {
  return {
    ttlMs: answerTimeoutMs() + 60_000,
    perUser: envInt("TUTOR_MAX_ACTIVE_ANSWERS_PER_USER", 2, { min: 1 }),
    everyone: envInt("TUTOR_MAX_ACTIVE_ANSWERS", 8, { min: 1 }),
  };
}

/** Why an answer could not be reserved. */
export type ReserveResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "busy" | "user_limit" | "global_limit" };

/** The key of the advisory lock that serializes reservations, so racing requests can't pass the limits together. */
const RESERVE_LOCK = "matteo:answer-reservations";

const LIVE = "answer_request_id IS NOT NULL AND answer_expires_at > now()";
/** The same, for a conversation aliased as `a`. */
const LIVE_A = "a.answer_request_id IS NOT NULL AND a.answer_expires_at > now()";

/**
 * Reserve the right to write an answer in a conversation the user owns. One conditional UPDATE takes it, only when
 * the conversation has no live reservation (one that ran out can be taken over) and the user and the server are
 * below their limits. The limits are counted from the database, so they hold across server instances; the advisory
 * lock makes the count and the update one step. `requestId` identifies the holder: only it can release.
 */
export async function reserveAnswer(
  userId: string,
  conversationId: string,
  requestId: string,
  limits: AnswerLimits = answerLimits()
): Promise<ReserveResult> {
  return withTransaction<ReserveResult>(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [RESERVE_LOCK]);
    const taken = await client.query(
      `UPDATE conversations SET answer_request_id = $3, answer_expires_at = now() + $4 * interval '1 millisecond', answer_stopped = false
       WHERE id = $1 AND user_id = $2
         AND (answer_request_id IS NULL OR answer_expires_at <= now())
         AND (SELECT count(*) FROM conversations a WHERE a.user_id = $2 AND ${LIVE_A}) < $5
         AND (SELECT count(*) FROM conversations a WHERE ${LIVE_A}) < $6
       RETURNING id`,
      [conversationId, userId, requestId, limits.ttlMs, limits.perUser, limits.everyone]
    );
    if (taken.rowCount) return { ok: true };

    // Not taken: find out why, for the message to the student.
    const { rows } = await client.query<{ busy: boolean | null; mine: string }>(
      `SELECT
         (SELECT ${LIVE} FROM conversations WHERE id = $1 AND user_id = $2) AS busy,
         (SELECT count(*) FROM conversations WHERE user_id = $2 AND ${LIVE}) AS mine`,
      [conversationId, userId]
    );
    const { busy, mine } = rows[0];
    if (busy === null) return { ok: false, reason: "not_found" };
    if (busy) return { ok: false, reason: "busy" };
    return { ok: false, reason: Number(mine) >= limits.perUser ? "user_limit" : "global_limit" };
  });
}

/** Release a reservation, but only the one `requestId` holds (one that ran out and was taken over isn't touched). */
export async function releaseAnswer(userId: string, conversationId: string, requestId: string) {
  const rows = await query<{ id: string }>(
    `UPDATE conversations SET answer_request_id = NULL, answer_expires_at = NULL, answer_stopped = false
     WHERE id = $1 AND user_id = $2 AND answer_request_id = $3 RETURNING id`,
    [conversationId, userId, requestId]
  );
  return rows.length > 0;
}
