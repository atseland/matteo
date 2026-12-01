import { queryOne } from "@/lib/db";

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Start of the fixed window that `now` falls into. */
export function windowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}

/** Seconds until the window that started at `start` ends (at least 1). */
export function secondsUntilReset(
  now: number,
  start: number,
  windowMs: number
): number {
  return Math.max(1, Math.ceil((start + windowMs - now) / 1000));
}

/**
 * Fixed-window rate limiter backed by Postgres, so the limit holds across
 * server instances and restarts. One atomic upsert per check.
 *
 * @param key - Unique identifier, e.g. `chat:${userId}`
 * @param limit - Max requests per window
 * @param windowMs - Window size in milliseconds (default 1 hour)
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 3_600_000
): Promise<RateLimitResult> {
  const now = Date.now();
  const start = windowStart(now, windowMs);

  const row = await queryOne<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count)
     VALUES ($1, to_timestamp($2 / 1000.0), 1)
     ON CONFLICT (key, window_start)
     DO UPDATE SET count = rate_limits.count + 1
     RETURNING count`,
    [key, start]
  );

  // Opportunistic cleanup of old windows (cheap with the primary key index).
  if (Math.random() < 0.01) {
    void queryOne(
      "DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'"
    ).catch(() => {});
  }

  if (row && row.count > limit) {
    return { allowed: false, retryAfterSeconds: secondsUntilReset(now, start, windowMs) };
  }
  return { allowed: true };
}
