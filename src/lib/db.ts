import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { envInt } from "./env";

const globalForDb = globalThis as unknown as { pgPool?: Pool };

/**
 * Shared connection pool. Cached on globalThis so Next.js dev-mode hot reloads
 * don't open a new pool on every change. Creating the pool does not connect,
 * so importing this module at build time is safe.
 */
export function getPool(): Pool {
  if (!globalForDb.pgPool) {
    globalForDb.pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: envInt("DATABASE_POOL_MAX", 10, { min: 1 }),
      // Fail instead of waiting forever when the pool is exhausted.
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForDb.pgPool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const { rows } = await getPool().query<T>(text, params);
  return rows;
}

export async function queryOne<T extends QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Run `fn` inside a transaction, rolling back if it throws. */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
