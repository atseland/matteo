import { describe, expect, it } from "vitest";
import { describeError, describeFailure } from "./chat-log";

describe("describeFailure", () => {
  it("gives a kind and a status, and nothing from the message", () => {
    const text = '429 {"error":{"message":"Rate limit for key sk-secret-123 reached. Prompt: hva er x^2?"}}';
    const described = describeFailure(text);
    expect(described).toBe("status=429 kind=rate_limit");
    expect(described).not.toMatch(/sk-secret|x\^2/);
  });

  it("recognises authentication, network and other failures", () => {
    expect(describeFailure("401 Unauthorized")).toBe("status=401 kind=auth");
    expect(describeFailure("fetch failed: ECONNRESET")).toBe("kind=network");
    expect(describeFailure("Something odd")).toBe("kind=other");
    expect(describeFailure(undefined)).toBe("kind=other");
  });
});

describe("describeError", () => {
  it("names the error type and a short code, not the message", () => {
    const error = Object.assign(new Error("password=hunter2"), { code: "ECONNRESET" });
    expect(describeError(error)).toBe("Error code=ECONNRESET");
    expect(describeError(new TypeError("secret"))).toBe("TypeError");
    expect(describeError("a string with secrets")).toBe("non-error");
  });

  it("ignores a code that isn't short and plain", () => {
    expect(describeError(Object.assign(new Error("x"), { code: "a secret value with spaces" }))).toBe("Error");
  });
});
