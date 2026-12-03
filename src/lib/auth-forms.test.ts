import { describe, expect, it } from "vitest";
import { passwordRuleProgress, safeNextPath, validateEmail, validatePassword } from "./auth-forms";

describe("safeNextPath", () => {
  it("keeps relative paths on this site", () => {
    expect(safeNextPath("/chat/0b9d6f2e-5c1a-4c39-9d0e-3f1c2b7a8e11")).toBe("/chat/0b9d6f2e-5c1a-4c39-9d0e-3f1c2b7a8e11");
    expect(safeNextPath("/settings?welcome=1")).toBe("/settings?welcome=1");
  });

  it("rejects other hosts and odd paths", () => {
    for (const value of [
      "https://evil.example/chat",
      "//evil.example/chat",
      "/\\evil.example",
      "/%0a/evil",
      "/\t/evil.example",
      "javascript:alert(1)",
      "chat",
      "",
      null,
      undefined,
      ["/chat"],
    ]) {
      const result = safeNextPath(value);
      if (result !== null) expect(new URL(result, "http://app.test").origin).toBe("http://app.test");
    }
    expect(safeNextPath("//evil.example/chat")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("https://evil.example/chat")).toBeNull();
  });

  it("never sends back to an auth page", () => {
    expect(safeNextPath("/login")).toBeNull();
    expect(safeNextPath("/reset-password/new?token=x")).toBeNull();
  });
});

describe("form validation", () => {
  it("explains a bad email in Norwegian", () => {
    expect(validateEmail("")).toMatch(/Skriv inn/);
    expect(validateEmail("ida.nordmann")).toBe("E-postadressen mangler @. Skriv den slik: navn@skole.no");
    expect(validateEmail("ida@nordmann")).toMatch(/navn@skole\.no/);
    expect(validateEmail(" elev@skole.no ")).toBeNull();
  });

  it("states the length rule for new passwords only", () => {
    expect(validatePassword("abc", "new")).toBe("Passordet må ha minst 8 tegn (nå har det 3).");
    expect(validatePassword("abc", "current")).toBeNull();
    expect(validatePassword("", "current")).toMatch(/Skriv inn/);
    expect(validatePassword("langtpassord", "new")).toBeNull();
  });
});

describe("passwordRuleProgress", () => {
  it("says how many characters the student has typed until the rule is met", () => {
    expect(passwordRuleProgress("")).toBe("Minst 8 tegn.");
    expect(passwordRuleProgress("matte1")).toBe("Minst 8 tegn. Du har skrevet 6.");
    expect(passwordRuleProgress("matte123")).toBe("Minst 8 tegn.");
  });
});
