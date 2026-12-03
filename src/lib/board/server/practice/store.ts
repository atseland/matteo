/**
 * The practice tasks behind an offer (db/migrations/017_practice_offers.sql): made and checked by code when it offered
 * them, kept on the server, and committed as they are when the student takes one. Authorization lives here: every
 * query filters on the session user, through the conversation they own.
 */
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import type { PracticeChoice } from "@/lib/ui-types";
import type { PracticeTask } from "./index";

/** The task code made for each choice of an offer: the board, its secrets, the step and what the student's message keeps. */
export type StoredPracticeTask = Pick<PracticeTask, "state" | "secrets" | "step" | "ui">;

/**
 * Keeps an offer's tasks, in place of the conversation's earlier offers. False when the conversation isn't the user's
 * own (nothing is written).
 */
export async function savePracticeTasks(
  userId: string,
  conversationId: string,
  offerId: string,
  boardVersion: number,
  tasks: Partial<Record<PracticeChoice, StoredPracticeTask>>
): Promise<boolean> {
  return withTransaction(async (client) => {
    const owned = await client.query("SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE", [conversationId, userId]);
    if (!owned.rowCount) return false;
    await writePracticeTasks(client, userId, conversationId, offerId, boardVersion, tasks);
    return true;
  });
}

/**
 * Writes an offer's tasks in place of the conversation's earlier ones, inside a transaction that has checked the
 * conversation is the user's (savePracticeTasks, or insertMessage with the answer that offers them).
 */
export async function writePracticeTasks(
  client: PoolClient,
  userId: string,
  conversationId: string,
  offerId: string,
  boardVersion: number,
  tasks: Partial<Record<PracticeChoice, StoredPracticeTask>>
): Promise<void> {
  await client.query("DELETE FROM practice_offers WHERE conversation_id = $1 AND user_id = $2", [conversationId, userId]);
  for (const [choice, task] of Object.entries(tasks)) {
    await client.query(
      `INSERT INTO practice_offers (offer_id, choice, conversation_id, user_id, board_version, task)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [offerId, choice, conversationId, userId, boardVersion, JSON.stringify(task)]
    );
  }
}

/** The task kept for an offer's choice, made for the board's `boardVersion`; null if there is none for this user. */
export async function practiceTask(
  userId: string,
  conversationId: string,
  offerId: string,
  choice: PracticeChoice,
  boardVersion: number
): Promise<StoredPracticeTask | null> {
  const rows = await query<{ task: StoredPracticeTask }>(
    `SELECT p.task
     FROM practice_offers p
     JOIN conversations c ON c.id = p.conversation_id
     WHERE p.offer_id = $1 AND p.choice = $2 AND p.conversation_id = $3 AND p.board_version = $4
       AND p.user_id = $5 AND c.user_id = $5`,
    [offerId, choice, conversationId, boardVersion, userId]
  );
  return rows[0]?.task ?? null;
}
