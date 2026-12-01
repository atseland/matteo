import { queryOne } from "@/lib/db";

export type StoredImage = {
  id: string;
  mime_type: string;
  data: Buffer;
};

export async function insertImage(
  userId: string,
  mimeType: string,
  data: Buffer
): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO images (user_id, mime_type, byte_size, data)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, mimeType, data.byteLength, data]
  );
  return row!.id;
}

/** Load an image only if it belongs to the user. */
export function getImage(userId: string, imageId: string) {
  return queryOne<StoredImage>(
    "SELECT id, mime_type, data FROM images WHERE id = $1 AND user_id = $2",
    [imageId, userId]
  );
}
