import { query, queryOne, withTransaction } from "@/lib/db";
import type { MessageUi } from "@/lib/ui-types";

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

export function listConversations(userId: string) {
  return query<Conversation>(
    `SELECT id, title, created_at, updated_at FROM conversations
     WHERE user_id = $1 ORDER BY updated_at DESC`,
    [userId]
  );
}

export function getConversation(userId: string, conversationId: string) {
  return queryOne<Conversation>(
    `SELECT id, title, created_at, updated_at FROM conversations
     WHERE id = $1 AND user_id = $2`,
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
 * Returns true when a conversation was deleted.
 */
export async function deleteConversation(userId: string, conversationId: string) {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ image_id: string }>(
      `SELECT m.image_id FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.id = $1 AND c.user_id = $2 AND m.image_id IS NOT NULL`,
      [conversationId, userId]
    );
    const deleted = await client.query(
      "DELETE FROM conversations WHERE id = $1 AND user_id = $2",
      [conversationId, userId]
    );
    if (rows.length > 0) {
      await client.query("DELETE FROM images WHERE user_id = $1 AND id = ANY($2::uuid[])", [
        userId,
        rows.map((r) => r.image_id),
      ]);
    }
    return (deleted.rowCount ?? 0) > 0;
  });
}

/** Set the title from the first user message, if it still has the default. */
export async function setTitleIfDefault(conversationId: string, text: string) {
  const title = text.length > 50 ? `${text.slice(0, 50)}...` : text;
  await query(
    "UPDATE conversations SET title = $2 WHERE id = $1 AND title = $3",
    [conversationId, title, DEFAULT_TITLE]
  );
}

export async function touchConversation(conversationId: string) {
  await query("UPDATE conversations SET updated_at = now() WHERE id = $1", [
    conversationId,
  ]);
}

/** Messages for a conversation the user owns, oldest first. */
export function listMessages(userId: string, conversationId: string) {
  return query<StoredMessage>(
    `SELECT m.id, m.role, m.content, m.sources, m.image_id, m.model, m.cas_calls, m.ui, m.created_at
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.conversation_id = $1 AND c.user_id = $2
     ORDER BY m.created_at ASC`,
    [conversationId, userId]
  );
}

/** The most recent `limit` messages, returned oldest first. */
export async function recentMessages(conversationId: string, limit: number) {
  const rows = await query<StoredMessage>(
    `SELECT id, role, content, sources, image_id, model, cas_calls, ui, created_at FROM messages
     WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [conversationId, limit]
  );
  return rows.reverse();
}

export async function insertMessage(message: {
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  sources?: MessageSource[];
  imageId?: string | null;
  model?: string | null;
  casCalls?: number;
  ui?: MessageUi[];
}) {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO messages (conversation_id, role, content, sources, image_id, model, cas_calls, ui)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      message.conversationId,
      message.role,
      message.content,
      JSON.stringify(message.sources ?? []),
      message.imageId ?? null,
      message.model ?? null,
      message.casCalls ?? 0,
      JSON.stringify(message.ui ?? []),
    ]
  );
  return row!.id;
}
