import { describe, expect, it } from "vitest";
import { getPool } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { DeadlinePassedError, query, withQueryDeadline } from "./query-deadline";

describe.skipIf(!hasDatabase)("query deadline (Postgres)", () => {
  it("is the plain query outside a deadline", async () => {
    expect(await query<{ n: number }>("SELECT 1 AS n")).toEqual([{ n: 1 }]);
  });

  it("lets a query finish inside the deadline", async () => {
    const rows = await withQueryDeadline(performance.now() + 5_000, () => query<{ n: number }>("SELECT 2 AS n"));
    expect(rows).toEqual([{ n: 2 }]);
  });

  it("stops a query that outlasts the deadline", async () => {
    const started = performance.now();
    await expect(
      withQueryDeadline(performance.now() + 150, () => query("SELECT pg_sleep(5)"))
    ).rejects.toThrow(/statement timeout/);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("stops a query that waits on a lock held by someone else", async () => {
    const holder = await getPool().connect();
    try {
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE app_settings IN ACCESS EXCLUSIVE MODE");
      await expect(
        withQueryDeadline(performance.now() + 200, () => query("SELECT count(*) FROM app_settings"))
      ).rejects.toThrow(/statement timeout/);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  });

  it("doesn't start a query after the deadline, and the timeout doesn't stay on the connection", async () => {
    await expect(withQueryDeadline(performance.now() - 1, () => query("SELECT 1"))).rejects.toBeInstanceOf(
      DeadlinePassedError
    );
    await withQueryDeadline(performance.now() + 100, () => query("SELECT 1"));
    // A later plain query on the pool isn't held to the earlier deadline.
    expect(await query("SELECT pg_sleep(0.3)")).toHaveLength(1);
  });
});
