import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool, query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import { deleteAllUnusedImages, getImage, insertImage } from "./images";

const bytes = (n: number) => Buffer.alloc(n, 1);
const quotas = { userBytes: 1000, totalBytes: 1_000_000_000_000 };

describe.skipIf(!hasDatabase)("images (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  async function insert(userId: string, size: number) {
    const result = await insertImage(userId, "image/jpeg", bytes(size), quotas);
    if (!result.ok) throw new Error(result.reason);
    return result.id;
  }

  it("only lets the owner load an image", async () => {
    const id = await insert(alice.id, 10);
    expect((await getImage(alice.id, id))?.id).toBe(id);
    expect(await getImage(bob.id, id)).toBeNull();
  });

  it("refuses an upload that would exceed the user's quota, and only that user's", async () => {
    const carol = await createTestUser();
    try {
      await insert(carol.id, 600);
      expect(await insertImage(carol.id, "image/jpeg", bytes(500), quotas)).toEqual({ ok: false, reason: "user_quota" });
      expect((await insertImage(carol.id, "image/jpeg", bytes(400), quotas)).ok).toBe(true);
      // Another user is not affected by carol's usage.
      expect((await insertImage(bob.id, "image/jpeg", bytes(900), quotas)).ok).toBe(true);
    } finally {
      await carol.cleanup();
    }
  });

  it("refuses an upload that would exceed the service quota", async () => {
    const [{ total }] = await query<{ total: string }>("SELECT COALESCE(SUM(byte_size), 0) AS total FROM images");
    const tight = { userBytes: 1e12, totalBytes: Number(total) + 100 };
    expect(await insertImage(alice.id, "image/jpeg", bytes(200), tight)).toEqual({ ok: false, reason: "total_quota" });
  });

  it("keeps concurrent uploads within the quota", async () => {
    const dave = await createTestUser();
    try {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => insertImage(dave.id, "image/jpeg", bytes(300), quotas))
      );
      expect(results.filter((r) => r.ok)).toHaveLength(3);
    } finally {
      await dave.cleanup();
    }
  });

  it("removes old unused images for every user, never recent or referenced ones", async () => {
    const oldA = await insert(alice.id, 10);
    const oldB = await insert(bob.id, 10);
    const oldUsed = await insert(alice.id, 10);
    const recent = await insert(bob.id, 10);
    await query("UPDATE images SET created_at = now() - interval '2 days' WHERE id = ANY($1)", [[oldA, oldB, oldUsed]]);
    const [conversation] = await query<{ id: string }>(
      "INSERT INTO conversations (user_id) VALUES ($1) RETURNING id",
      [alice.id]
    );
    await query("INSERT INTO messages (conversation_id, role, content, image_id) VALUES ($1, 'user', 'x', $2)", [
      conversation.id,
      oldUsed,
    ]);

    expect(await deleteAllUnusedImages({ onlyUsers: [alice.id, bob.id] })).toBe(2);
    expect(await getImage(alice.id, oldA)).toBeNull();
    expect(await getImage(bob.id, oldB)).toBeNull();
    expect(await getImage(alice.id, oldUsed)).not.toBeNull();
    expect(await getImage(bob.id, recent)).not.toBeNull();
  });

  it("does not remove an old image that a message is being saved with", async () => {
    const id = await insert(alice.id, 10);
    await query("UPDATE images SET created_at = now() - interval '2 days' WHERE id = $1", [id]);
    const [conversation] = await query<{ id: string }>(
      "INSERT INTO conversations (user_id) VALUES ($1) RETURNING id",
      [alice.id]
    );
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO messages (conversation_id, role, content, image_id) VALUES ($1, 'user', 'x', $2)", [
        conversation.id,
        id,
      ]);
      // The message is not committed yet, but it holds a lock on the image.
      expect(await deleteAllUnusedImages({ onlyUsers: [alice.id] })).toBe(0);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect(await getImage(alice.id, id)).not.toBeNull();
    const [message] = await query<{ image_id: string | null }>("SELECT image_id FROM messages WHERE conversation_id = $1", [
      conversation.id,
    ]);
    expect(message.image_id).toBe(id);
  });
});
