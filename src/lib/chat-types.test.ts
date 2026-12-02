import { describe, expect, it } from "vitest";
import { ANSWER_WINDOW_MS, isAnswering } from "./chat-types";

describe("isAnswering", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  it("is true while the student's last message is newer than the end of the last turn", () => {
    expect(isAnswering({ updated_at: at(20_000) }, { role: "user", created_at: at(10_000) }, now)).toBe(true);
  });

  it("is false once the turn has ended, answered or not", () => {
    expect(isAnswering({ updated_at: at(1_000) }, { role: "user", created_at: at(10_000) }, now)).toBe(false);
    expect(isAnswering({ updated_at: at(20_000) }, { role: "assistant", created_at: at(10_000) }, now)).toBe(false);
    expect(isAnswering({ updated_at: at(20_000) }, undefined, now)).toBe(false);
  });

  it("gives up on a turn that never ended (its server went away)", () => {
    const asked = ANSWER_WINDOW_MS + 1_000;
    expect(isAnswering({ updated_at: at(asked + 1_000) }, { role: "user", created_at: at(asked) }, now)).toBe(false);
  });
});
