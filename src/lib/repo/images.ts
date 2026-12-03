import type { PoolClient } from "pg";
import { query, queryOne, withTransaction } from "@/lib/db";

export type StoredImage = {
  id: string;
  mime_type: string;
  data: Buffer;
};

export type ImageQuotas = {
  userBytes: number;
  totalBytes: number;
  /** For a guest's upload: the room all guests' images share. */
  guestTotalBytes?: number;
};

export type InsertImageResult =
  | { ok: true; id: string }
  | { ok: false; reason: "user_quota" | "total_quota" };

/** Arbitrary but fixed key; serializes quota checks so two uploads can't both claim the last bytes. */
const QUOTA_LOCK_KEY = 7_340_001;

/** Wait for the right to check quotas and insert images; held until the transaction ends. */
export async function lockImageQuotas(client: PoolClient) {
  await client.query("SELECT pg_advisory_xact_lock($1)", [QUOTA_LOCK_KEY]);
}

/** Why an image of this size doesn't fit in the quotas, or null when it does. Takes the quota lock. */
export async function quotaRefusal(
  client: PoolClient,
  userId: string,
  byteSize: number,
  quotas: ImageQuotas
): Promise<"user_quota" | "total_quota" | null> {
  await lockImageQuotas(client);
  const { rows } = await client.query<{ user_bytes: string; total_bytes: string }>(
    `SELECT COALESCE(SUM(byte_size) FILTER (WHERE user_id = $1), 0) AS user_bytes,
            COALESCE(SUM(byte_size), 0) AS total_bytes
     FROM images`,
    [userId]
  );
  if (Number(rows[0].user_bytes) + byteSize > quotas.userBytes) return "user_quota";
  if (Number(rows[0].total_bytes) + byteSize > quotas.totalBytes) return "total_quota";
  if (quotas.guestTotalBytes !== undefined) {
    const guests = await client.query<{ bytes: string }>(
      `SELECT COALESCE(SUM(i.byte_size), 0) AS bytes FROM "user" u JOIN images i ON i.user_id = u.id
       WHERE u."isAnonymous"`
    );
    if (Number(guests.rows[0].bytes) + byteSize > quotas.guestTotalBytes) return "total_quota";
  }
  return null;
}

/**
 * Insert an image if the user's and the service's storage quotas still have room. The sums and the insert run in
 * one transaction under an advisory lock, so concurrent uploads can't overshoot.
 */
export async function insertImage(
  userId: string,
  mimeType: string,
  data: Buffer,
  quotas?: ImageQuotas
): Promise<InsertImageResult> {
  return withTransaction<InsertImageResult>(async (client) => {
    if (quotas) {
      const reason = await quotaRefusal(client, userId, data.byteLength, quotas);
      if (reason) return { ok: false, reason };
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO images (user_id, mime_type, byte_size, data)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, mimeType, data.byteLength, data]
    );
    return { ok: true, id: rows[0].id };
  });
}

/** Remove the user's uploads older than a day that no message refers to. */
export async function deleteUnusedImages(userId: string) {
  await query(
    `DELETE FROM images i
     WHERE i.user_id = $1
       AND i.created_at < now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.image_id = i.id)`,
    [userId]
  );
}

/** Most images one cleanup run removes, so a run never holds locks or the database for long. */
export const CLEANUP_BATCH_SIZE = 500;

/**
 * Remove up to one batch of uploads older than a day that no message refers to. Returns how many were removed;
 * a full batch means there may be more. `onlyUsers` limits the run to those users (tests); by default every
 * user's images are considered.
 *
 * The candidates are locked first, and the message references are checked again in a second statement. Under
 * READ COMMITTED that statement sees messages committed since the first. A message that is saved with the image
 * after the lock waits for it, and then fails on the foreign key, instead of silently losing its image.
 */
export async function deleteAllUnusedImages(options: { onlyUsers?: string[] } = {}): Promise<number> {
  return withTransaction(async (client) => {
    const { rows: candidates } = await client.query<{ id: string }>(
      `SELECT i.id FROM images i
       WHERE i.created_at < now() - interval '1 day'
         AND ($1::text[] IS NULL OR i.user_id = ANY($1))
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.image_id = i.id)
       LIMIT $2
       FOR UPDATE OF i SKIP LOCKED`,
      [options.onlyUsers ?? null, CLEANUP_BATCH_SIZE]
    );
    if (candidates.length === 0) return 0;
    const { rowCount } = await client.query(
      `DELETE FROM images i
       WHERE i.id = ANY($1)
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.image_id = i.id)`,
      [candidates.map((c) => c.id)]
    );
    return rowCount ?? 0;
  });
}

/** Load an image only if it belongs to the user. */
export function getImage(userId: string, imageId: string) {
  return queryOne<StoredImage>(
    "SELECT id, mime_type, data FROM images WHERE id = $1 AND user_id = $2",
    [imageId, userId]
  );
}
