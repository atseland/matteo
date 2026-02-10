/** Simple in-memory sliding window rate limiter. */

type WindowEntry = {
  timestamps: number[];
};

const store = new Map<string, WindowEntry>();

// Clean up old entries periodically (every 5 minutes)
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store) {
      entry.timestamps = entry.timestamps.filter(
        (t) => now - t < 3600_000
      );
      if (entry.timestamps.length === 0) {
        store.delete(key);
      }
    }
  }, 300_000);
}

type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Check if a request is within the rate limit.
 * @param key - Unique identifier (e.g., `chat:${userId}`)
 * @param limit - Max requests per window
 * @param windowMs - Window size in milliseconds (default 1 hour)
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 3600_000
): RateLimitResult {
  const now = Date.now();
  let entry = store.get(key);

  if (!entry) {
    entry = { timestamps: [] };
    store.set(key, entry);
  }

  // Remove timestamps outside the window
  entry.timestamps = entry.timestamps.filter((t) => now - t < windowMs);

  if (entry.timestamps.length >= limit) {
    const oldestInWindow = entry.timestamps[0];
    const retryAfterMs = oldestInWindow + windowMs - now;
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  entry.timestamps.push(now);
  return { allowed: true };
}
