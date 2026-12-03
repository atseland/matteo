import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient, QueryResultRow } from "pg";
import { getPool, query as plainQuery } from "@/lib/db";

/**
 * A deadline for database queries: those of one tutor answer, or of its search (which has a shorter one). An answer's
 * work must not outlive its reservation, and a query that waits on a lock (during a knowledge import, say) can't be
 * stopped from the outside once it is sent. So inside `withQueryDeadline`, `query`:
 * - starts nothing once the deadline has passed (DeadlinePassedError);
 * - waits for a connection from the pool only until the deadline (a connection that comes later goes straight back);
 * - runs the statement in a transaction with `statement_timeout` set to what is left: Postgres gives up the query,
 *   and the lock wait, when the deadline passes.
 *
 * `deadline` is a `performance.now()` time. Nested deadlines keep the nearest. Outside `withQueryDeadline`, `query` is
 * the plain one.
 */
const store = new AsyncLocalStorage<number>();

export function withQueryDeadline<T>(deadline: number | undefined, fn: () => T): T {
  if (deadline === undefined) return fn();
  const outer = store.getStore();
  return store.run(outer === undefined ? deadline : Math.min(outer, deadline), fn);
}

/** The deadline the current code runs under, if any. */
export function currentQueryDeadline(): number | undefined {
  return store.getStore();
}

export class DeadlinePassedError extends Error {
  constructor() {
    super("The answer's deadline has passed");
    this.name = "DeadlinePassedError";
  }
}

/** A connection from the pool by the deadline; one that comes after it is released at once. */
async function connectBy(deadline: number): Promise<PoolClient> {
  const left = deadline - performance.now();
  if (left <= 0) throw new DeadlinePassedError();
  const connecting = getPool().connect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlinePassedError()), left);
  });
  try {
    return await Promise.race([connecting, late]);
  } catch (error) {
    connecting.then((client) => client.release(), () => undefined);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const deadline = store.getStore();
  if (deadline === undefined) return plainQuery<T>(text, params);
  const client = await connectBy(deadline);
  try {
    const left = Math.floor(deadline - performance.now());
    if (left <= 0) throw new DeadlinePassedError();
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(left)]);
      const { rows } = await client.query<T>(text, params);
      await client.query("COMMIT");
      return rows;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  } finally {
    client.release();
  }
}
