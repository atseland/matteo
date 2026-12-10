import type { BoardStep } from "@/lib/board/stream";
import type { BoardSecrets, BoardState } from "@/lib/board/server/state";
import { withTransaction } from "@/lib/db";
import { newIds } from "@/lib/guest/example-ids";
import { hasDiskReserve, imageQuotas } from "@/lib/image-limits";
import type { MessageSource } from "@/lib/repo/conversations";
import { lockImageQuotas, quotaRefusal } from "@/lib/repo/images";
import type { MessageUi } from "@/lib/ui-types";
import type { PoolClient } from "pg";

/**
 * Data access for guest accounts. Like the other repositories, everything on a user's data filters on the user id;
 * the cleanup is the one function that picks users itself, and it can only pick guests.
 */

export type ExampleConversation = {
  title: string;
  messages: {
    role: "user" | "assistant";
    content: string;
    sources?: MessageSource[];
    model?: string;
    casCalls?: number;
    ui?: MessageUi[];
    image?: { mimeType: string; data: Buffer };
  }[];
  /**
   * The board v2 (board_states and board_steps) as the recording left it, with placeholders for its ids
   * (src/lib/guest/example-ids.ts); `message`: the step's message, by its position in `messages`.
   */
  board?: {
    version: number;
    state: BoardState;
    secrets: BoardSecrets;
    steps: { id: string; answer: string; message: number; n: number; version: number; step: BoardStep; state: BoardState; secrets: BoardSecrets }[];
  };
};

/** Added to a message whose photo there was no room to store. */
export const PHOTO_LEFT_OUT = "(Bildet er utelatt fra dette eksempelet, fordi det ikke er plass til å lagre det.)";

/**
 * Copy the ready-made example conversations into a guest's account, in one transaction, dated just before now and the
 * first one newest (welcomeGuest then adds the empty conversation the guest starts in, above them). Does nothing for anyone who isn't a guest, or who has conversations already.
 * A photo is stored only where an upload would be (the disk reserve and the image quotas); without it, the message says
 * that it is left out, and the rest of the conversation is copied as it is. A board v2 is copied with new ids for its
 * steps, its answers and everything else the recording named by an id, so no two guests share one.
 */
export async function insertExampleConversations(userId: string, examples: readonly ExampleConversation[]) {
  const hasPhotos = examples.some((e) => e.messages.some((m) => m.image));
  const diskHasRoom = hasPhotos && (await hasDiskReserve());
  await withTransaction(async (client) => {
    // Before the user row is locked: an upload takes the two in this order.
    if (hasPhotos) await lockImageQuotas(client);
    const guest = await client.query(
      `SELECT 1 FROM "user" u WHERE u.id = $1 AND u."isAnonymous"
         AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.user_id = u.id)
       FOR UPDATE`,
      [userId]
    );
    if (!guest.rowCount) return;

    for (const [index, example] of examples.entries()) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO conversations (user_id, title, created_at, updated_at)
         VALUES ($1, $2, now() - interval '1 hour', now() - $3 * interval '1 second') RETURNING id`,
        [userId, example.title, index + 1]
      );
      // New ids for the example's own (its board's, and any its messages name), the same within the example.
      const ids = newIds();
      const messageIds: string[] = [];
      for (const [position, message] of example.messages.entries()) {
        let imageId: string | null = null;
        let content = message.content;
        if (message.image) {
          const fits = diskHasRoom && !(await quotaRefusal(client, userId, message.image.data.byteLength, imageQuotas(true)));
          if (fits) {
            const image = await client.query<{ id: string }>(
              "INSERT INTO images (user_id, mime_type, byte_size, data) VALUES ($1, $2, $3, $4) RETURNING id",
              [userId, message.image.mimeType, message.image.data.byteLength, message.image.data]
            );
            imageId = image.rows[0].id;
          } else content = `${content}\n\n${PHOTO_LEFT_OUT}`;
        }
        // One second apart, in the order they were written.
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO messages (conversation_id, role, content, sources, image_id, model, cas_calls, ui, is_example, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, now() - interval '1 hour' + $9 * interval '1 second')
           RETURNING id`,
          [
            rows[0].id,
            message.role,
            content,
            JSON.stringify(message.sources ?? []),
            imageId,
            message.model ?? null,
            message.casCalls ?? 0,
            JSON.stringify(ids.swap(message.ui ?? [])),
            position,
          ]
        );
        messageIds.push(inserted.rows[0].id);
      }
      if (example.board) await insertExampleBoard(client, userId, rows[0].id, example.board, messageIds, ids);
    }
  });
}

/** An example's board v2, in the transaction that copies its conversation (`messageIds`: its messages, in order). */
async function insertExampleBoard(
  client: PoolClient,
  userId: string,
  conversationId: string,
  board: NonNullable<ExampleConversation["board"]>,
  messageIds: readonly string[],
  { id, swap }: ReturnType<typeof newIds>
) {
  await client.query(
    `INSERT INTO board_states (conversation_id, user_id, version, state, secrets) VALUES ($1, $2, $3, $4, $5)`,
    [conversationId, userId, board.version, JSON.stringify(swap(board.state)), JSON.stringify(swap(board.secrets))]
  );
  for (const step of board.steps) {
    await client.query(
      `INSERT INTO board_steps (id, conversation_id, message_id, answer_id, n, version, step, state, secrets)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id(step.id),
        conversationId,
        messageIds[step.message],
        id(step.answer),
        step.n,
        step.version,
        JSON.stringify(swap(step.step)),
        JSON.stringify(swap(step.state)),
        JSON.stringify(swap(step.secrets)),
      ]
    );
  }
}

/** Rate-limit rows are keyed "<what>:<user id>"; these are the per-user ones (see checkRateLimit's callers). */
const USER_RATE_LIMITS = ["chat", "image", "demo", "oauth-login"];

/**
 * Delete up to `limit` guest accounts older than `maxAgeDays`, with everything they own: sessions, conversations,
 * messages, images, settings and credentials go with the user row (ON DELETE CASCADE), and the rows keyed on the user
 * without a foreign key are removed here. Returns how many guests were removed; a full batch means there may be more.
 * `onlyUsers` limits the run to those users (tests). A user who isn't a guest is never touched.
 */
export async function deleteExpiredGuests({
  maxAgeDays,
  limit,
  onlyUsers,
}: {
  maxAgeDays: number;
  limit: number;
  onlyUsers?: string[];
}): Promise<number> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM "user"
       WHERE "isAnonymous" AND "createdAt" < now() - $1 * interval '1 day'
         AND ($3::text[] IS NULL OR id = ANY($3))
       ORDER BY "createdAt" LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [maxAgeDays, limit, onlyUsers ?? null]
    );
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id);
    await client.query("DELETE FROM rate_limits WHERE key = ANY($1)", [
      ids.flatMap((id) => USER_RATE_LIMITS.map((name) => `${name}:${id}`)),
    ]);
    await client.query("DELETE FROM verification WHERE value = ANY($1)", [ids]);
    await client.query(`DELETE FROM "user" WHERE id = ANY($1) AND "isAnonymous"`, [ids]);
    return ids.length;
  });
}
