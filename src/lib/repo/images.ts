import { query, queryOne, withTransaction } from "@/lib/db";

export type StoredImage = {
  id: string;
  mime_type: string;
  data: Buffer;
};

export type ImageQuotas = { userBytes: number; totalBytes: number };

export type InsertImageResult =
  | { ok: true; id: string }
  | { ok: false; reason: "user_quota" | "total_quota" };

/** Arbitrary but fixed key; serializes quota checks so two uploads can't both claim the last bytes. */
const QUOTA_LOCK_KEY = 7_340_001;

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
      await client.query("SELECT pg_advisory_xact_lock($1)", [QUOTA_LOCK_KEY]);
      const { rows } = await client.query<{ user_bytes: string; total_bytes: string }>(
        `SELECT COALESCE(SUM(byte_size) FILTER (WHERE user_id = $1), 0) AS user_bytes,
                COALESCE(SUM(byte_size), 0) AS total_bytes
         FROM images`,
        [userId]
      );
      if (Number(rows[0].user_bytes) + data.byteLength > quotas.userBytes) {
        return { ok: false, reason: "user_quota" };
      }
      if (Number(rows[0].total_bytes) + data.byteLength > quotas.totalBytes) {
        return { ok: false, reason: "total_quota" };
      }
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

/** Remove every user's uploads older than a day that no message refers to. Returns how many were removed. */
export async function deleteAllUnusedImages(): Promise<number> {
  const rows = await query<{ id: string }>(
    `DELETE FROM images i
     WHERE i.created_at < now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.image_id = i.id)
     RETURNING i.id`
  );
  return rows.length;
}

/** Load an image only if it belongs to the user. */
export function getImage(userId: string, imageId: string) {
  return queryOne<StoredImage>(
    "SELECT id, mime_type, data FROM images WHERE id = $1 AND user_id = $2",
    [imageId, userId]
  );
}
