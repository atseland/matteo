import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { checkRateLimit, secondsUntilReset, windowStart } from "./rate-limit";

describe("windowStart", () => {
  it("rounds down to the start of the window", () => {
    expect(windowStart(3_599_999, 3_600_000)).toBe(0);
    expect(windowStart(3_600_000, 3_600_000)).toBe(3_600_000);
    expect(windowStart(5_000, 1_000)).toBe(5_000);
  });
});

describe("secondsUntilReset", () => {
  it("counts down to the end of the window", () => {
    expect(secondsUntilReset(0, 0, 60_000)).toBe(60);
    expect(secondsUntilReset(59_500, 0, 60_000)).toBe(1);
  });

  it("never returns less than one second", () => {
    expect(secondsUntilReset(60_000, 0, 60_000)).toBe(1);
  });
});

describe.skipIf(!hasDatabase)("checkRateLimit (Postgres)", () => {
  const prefix = `test:${randomUUID()}`;

  afterAll(async () => {
    await query("DELETE FROM rate_limits WHERE key LIKE $1", [`${prefix}%`]);
  });

  it("allows requests up to the limit, then blocks", async () => {
    const key = `${prefix}:limit`;
    for (let i = 0; i < 3; i++) {
      expect((await checkRateLimit(key, 3, 60_000)).allowed).toBe(true);
    }
    const blocked = await checkRateLimit(key, 3, 60_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("counts concurrent requests atomically", async () => {
    const key = `${prefix}:concurrent`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => checkRateLimit(key, 5, 60_000))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("tracks keys independently", async () => {
    expect((await checkRateLimit(`${prefix}:a`, 1, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit(`${prefix}:b`, 1, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit(`${prefix}:a`, 1, 60_000)).allowed).toBe(false);
  });
});
