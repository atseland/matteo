import { AsyncLocalStorage } from "node:async_hooks";
import type { QueryResultRow } from "pg";
import { query as plainQuery, withTransaction } from "@/lib/db";

/**
 * A deadline for the database queries of one tutor answer. An answer's work must not outlive its reservation, and a
 * query that waits on a lock (during a knowledge import, say) can't be stopped from the outside once it is sent. So
 * inside `withQueryDeadline`, `query` runs each statement in a transaction with `statement_timeout` set to what is
 * left of the deadline: Postgres gives up the query, and the lock wait, when the deadline passes.
 *
 * `deadline` is a `performance.now()` time. Outside `withQueryDeadline`, `query` is the plain one.
 */
const store = new AsyncLocalStorage<number>();

export function withQueryDeadline<T>(deadline: number | undefined, fn: () => T): T {
  return deadline === undefined ? fn() : store.run(deadline, fn);
}

export class DeadlinePassedError extends Error {
  constructor() {
    super("The answer's deadline has passed");
    this.name = "DeadlinePassedError";
  }
}

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const deadline = store.getStore();
  if (deadline === undefined) return plainQuery<T>(text, params);
  const left = Math.floor(deadline - performance.now());
  if (left <= 0) throw new DeadlinePassedError();
  return withTransaction(async (client) => {
    await client.query("SELECT set_config('statement_timeout', $1, true)", [String(left)]);
    const { rows } = await client.query<T>(text, params);
    return rows;
  });
}
