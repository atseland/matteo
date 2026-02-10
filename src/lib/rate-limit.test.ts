import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkRateLimit } from "./rate-limit";

describe("checkRateLimit", () => {
  beforeEach(() => {
    // Use unique keys per test to avoid cross-test state
  });

  it("allows requests within the limit", () => {
    const key = `test-allow-${Date.now()}`;
    const result = checkRateLimit(key, 5, 60_000);
    expect(result.allowed).toBe(true);
  });

  it("allows up to the limit", () => {
    const key = `test-up-to-${Date.now()}`;
    for (let i = 0; i < 3; i++) {
      const result = checkRateLimit(key, 3, 60_000);
      expect(result.allowed).toBe(true);
    }
  });

  it("blocks after exceeding the limit", () => {
    const key = `test-block-${Date.now()}`;
    for (let i = 0; i < 3; i++) {
      checkRateLimit(key, 3, 60_000);
    }
    const result = checkRateLimit(key, 3, 60_000);
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it("allows again after window expires", () => {
    const key = `test-expire-${Date.now()}`;
    vi.useFakeTimers();

    for (let i = 0; i < 3; i++) {
      checkRateLimit(key, 3, 1000);
    }
    expect(checkRateLimit(key, 3, 1000).allowed).toBe(false);

    // Advance time past the window
    vi.advanceTimersByTime(1500);
    expect(checkRateLimit(key, 3, 1000).allowed).toBe(true);

    vi.useRealTimers();
  });

  it("tracks different keys independently", () => {
    const key1 = `test-key1-${Date.now()}`;
    const key2 = `test-key2-${Date.now()}`;

    for (let i = 0; i < 3; i++) {
      checkRateLimit(key1, 3, 60_000);
    }
    expect(checkRateLimit(key1, 3, 60_000).allowed).toBe(false);
    expect(checkRateLimit(key2, 3, 60_000).allowed).toBe(true);
  });
});
