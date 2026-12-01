import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";

/**
 * Database tests run against the Postgres from docker-compose.yml (or the
 * service container in CI) and are skipped when DATABASE_URL is not set.
 */
export const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Create a throwaway user; deleting it cascades to everything it owns. */
export async function createTestUser(): Promise<{ id: string; cleanup: () => Promise<void> }> {
  const id = `test-${randomUUID()}`;
  await query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Test', $2, false)`,
    [id, `${id}@example.test`]
  );
  return { id, cleanup: async () => void (await query(`DELETE FROM "user" WHERE id = $1`, [id])) };
}
