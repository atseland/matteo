import { withTransaction } from "@/lib/db";
import type { MessageSource } from "@/lib/repo/conversations";
import type { MessageUi } from "@/lib/ui-types";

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
};

/**
 * Copy the ready-made example conversations into a guest's account, in one transaction. The first one is the newest,
 * so it is the one the guest lands in. Does nothing for anyone who isn't a guest, or who has conversations already.
 */
export async function insertExampleConversations(userId: string, examples: readonly ExampleConversation[]) {
  await withTransaction(async (client) => {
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
      for (const [position, message] of example.messages.entries()) {
        let imageId: string | null = null;
        if (message.image) {
          const image = await client.query<{ id: string }>(
            "INSERT INTO images (user_id, mime_type, byte_size, data) VALUES ($1, $2, $3, $4) RETURNING id",
            [userId, message.image.mimeType, message.image.data.byteLength, message.image.data]
          );
          imageId = image.rows[0].id;
        }
        // One second apart, in the order they were written.
        await client.query(
          `INSERT INTO messages (conversation_id, role, content, sources, image_id, model, cas_calls, ui, is_example, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, now() - interval '1 hour' + $9 * interval '1 second')`,
          [
            rows[0].id,
            message.role,
            message.content,
            JSON.stringify(message.sources ?? []),
            imageId,
            message.model ?? null,
            message.casCalls ?? 0,
            JSON.stringify(message.ui ?? []),
            position,
          ]
        );
      }
    }
  });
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

/**
 * A guest has created an account: move what they did to it. Only conversations the guest wrote in are moved (not
 * untouched examples), with their images, and the chosen tutor name. Only into an account made after the guest's:
 * logging in to an older account from the same browser takes nothing along. Returns how many conversations moved.
 */
export async function adoptGuestData(guestId: string, accountId: string): Promise<number> {
  return withTransaction(async (client) => {
    const pair = await client.query(
      `SELECT 1 FROM "user" g JOIN "user" a ON a.id = $2
       WHERE g.id = $1 AND g."isAnonymous" AND a."isAnonymous" IS NOT TRUE AND a."createdAt" >= g."createdAt"
       FOR UPDATE OF g, a`,
      [guestId, accountId]
    );
    if (!pair.rowCount) return 0;

    const { rows } = await client.query<{ id: string }>(
      `UPDATE conversations c SET user_id = $2
       WHERE c.user_id = $1 AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND NOT m.is_example)
       RETURNING id`,
      [guestId, accountId]
    );
    await client.query(
      `UPDATE images SET user_id = $2
       WHERE user_id = $1
         AND id IN (SELECT image_id FROM messages WHERE conversation_id = ANY($3::uuid[]) AND image_id IS NOT NULL)`,
      [guestId, accountId, rows.map((r) => r.id)]
    );
    await client.query(
      `INSERT INTO user_settings (user_id, tutor_name)
       SELECT $2, tutor_name FROM user_settings WHERE user_id = $1
       ON CONFLICT (user_id) DO NOTHING`,
      [guestId, accountId]
    );
    return rows.length;
  });
}
