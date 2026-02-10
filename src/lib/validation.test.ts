import { describe, it, expect } from "vitest";
import { sanitizeText, validateMessageLength } from "./validation";

describe("sanitizeText", () => {
  it("strips HTML tags", () => {
    expect(sanitizeText("hello <script>alert('xss')</script> world")).toBe(
      "hello alert('xss') world"
    );
  });

  it("strips nested HTML tags", () => {
    expect(sanitizeText("<div><b>bold</b></div>")).toBe("bold");
  });

  it("preserves LaTeX notation", () => {
    expect(sanitizeText("$x^2 + y^2 = r^2$")).toBe("$x^2 + y^2 = r^2$");
  });

  it("preserves Norwegian characters", () => {
    expect(sanitizeText("Hva er den deriverte av æøå?")).toBe(
      "Hva er den deriverte av æøå?"
    );
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeText("")).toBe("");
  });

  it("preserves math angle brackets in context", () => {
    // This is a known trade-off: < and > in math like "x < 5" are fine
    // since they aren't part of an HTML tag pattern
    expect(sanitizeText("Løs x < 5")).toBe("Løs x < 5");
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
