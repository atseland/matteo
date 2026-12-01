import { describe, it, expect } from "vitest";
import { sanitizeText, validateMessageLength } from "./validation";

describe("sanitizeText", () => {
  it("keeps inequalities intact", () => {
    expect(sanitizeText("Løs x < 3 og y > 2")).toBe("Løs x < 3 og y > 2");
    expect(sanitizeText("a<b>c")).toBe("a<b>c");
  });

  it("keeps text that looks like HTML (rendered as plain text later)", () => {
    expect(sanitizeText("<b>fet</b>")).toBe("<b>fet</b>");
  });

  it("preserves LaTeX notation", () => {
    expect(sanitizeText("$x^2 + y^2 = r^2$")).toBe("$x^2 + y^2 = r^2$");
  });

  it("preserves Norwegian characters, newlines and tabs", () => {
    expect(sanitizeText("Hva er æøå?\n\tSvar")).toBe("Hva er æøå?\n\tSvar");
  });

  it("removes control characters", () => {
    expect(sanitizeText("a\u0000b\u0007c\u007F")).toBe("abc");
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeText("")).toBe("");
  });
});

describe("validateMessageLength", () => {
  it("returns null for valid length", () => {
    expect(validateMessageLength("hello")).toBeNull();
  });

  it("returns error for messages exceeding max length", () => {
    const longMessage = "a".repeat(5001);
    expect(validateMessageLength(longMessage)).toBeTruthy();
  });

  it("allows custom max length", () => {
    expect(validateMessageLength("hello", 3)).toBeTruthy();
    expect(validateMessageLength("hi", 3)).toBeNull();
  });

  it("allows exactly max length", () => {
    expect(validateMessageLength("abc", 3)).toBeNull();
  });
});
