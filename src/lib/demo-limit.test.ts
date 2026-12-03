// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearAllHeld, clearHeld, followResend, readHeld, saveHeld, withRestored, type HeldQuestion } from "@/lib/client/held-question";
import { demoLimitText, demoStillUsedUp } from "./demo-limit";

describe("what a used-up demo says", () => {
  it("names the limit that turned the question down", () => {
    expect(demoLimitText({ scope: "student", limit: 40, guest: false }, { held: true })).toMatchObject({
      title: "Dagens 40 svar er brukt opp",
      body: "Du får 40 nye i morgen. Spørsmålet ditt er lagret i denne nettleseren, så du slipper å skrive det på nytt.",
      action: { label: "Koble til din egen AI-konto", href: "/settings#tilkoblinger" },
    });
    expect(demoLimitText({ scope: "student", limit: 15, guest: true }, { held: false })).toMatchObject({
      title: "Dagens 15 svar som gjest er brukt opp",
      body: "Du får 15 nye i morgen.",
      action: { label: "Lag en konto", href: "/signup" },
      note: expect.stringContaining("En ny konto starter tom"),
    });
    expect(demoLimitText({ scope: "guests", limit: 15, guest: true }, { held: false }).title).toBe("Gjestedemoen er brukt opp for i dag");
    const everyone = demoLimitText({ scope: "everyone", limit: 40, guest: false }, { held: false });
    expect(everyone.title).toBe("Demoen har brukt opp dagens svar for alle");
    expect(everyone.body).not.toContain("40");
  });

  it("is used up when the student or the shared pot has nothing left, not with an own account", () => {
    expect(demoStillUsedUp({ remaining: 0, usedUp: false })).toBe(true);
    expect(demoStillUsedUp({ remaining: 12, usedUp: true })).toBe(true);
    expect(demoStillUsedUp({ remaining: 1, usedUp: false })).toBe(false);
    expect(demoStillUsedUp(null)).toBe(false);
  });
});

describe("a question kept for later", () => {
  const held: HeldQuestion = { text: "Hva gjør jeg nå?", limit: { scope: "student", limit: 40, guest: false } };
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });
  const DAY = 24 * 60 * 60 * 1000;

  it("expires after a week, a guest's no later than guest data is kept", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00Z") });
    saveHeld("a", held);
    saveHeld("b", held, { guestDays: 2 });
    saveHeld("c", held, { guestDays: 30 });
    vi.advanceTimersByTime(2 * DAY - 1000);
    expect(readHeld("b")).toEqual(held);
    vi.advanceTimersByTime(2000);
    // Reading any of them also removes those whose time is up.
    expect(readHeld("a")).toEqual(held);
    expect(window.localStorage.getItem("matteo:usendt:b")).toBeNull();
    vi.advanceTimersByTime(5 * DAY);
    expect(readHeld("c")).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it("stays stored until the server has taken a message made from it", () => {
    const resend = followResend("a");
    saveHeld("a", held);
    // Sent before it is back in the input: that was something else.
    resend.send({ text: "Noe annet" });
    resend.taken();
    expect(readHeld("a")).toEqual(held);

    resend.givenBack();
    resend.send({ text: "Hva gjør jeg nå, da?" });
    expect(readHeld("a")?.text).toBe("Hva gjør jeg nå, da?");
    resend.turnedDown();
    resend.taken();
    expect(readHeld("a")).not.toBeNull();

    // A question from the board takes nothing with it.
    resend.sendOther();
    resend.taken();
    expect(readHeld("a")).not.toBeNull();

    // No answer from the server: it stays, also past what is written next.
    resend.send({ text: "Hva gjør jeg nå, da?" });
    resend.unanswered();
    resend.send({ text: "Hei" });
    resend.taken();
    expect(readHeld("a")?.text).toBe("Hva gjør jeg nå, da?");

    resend.givenBack();
    resend.send({ text: "Hva gjør jeg nå, da?" });
    resend.taken();
    expect(readHeld("a")).toBeNull();
  });

  it("says so, without failing, when the browser can't store it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(saveHeld("a", held)).toBe(false);
    const resend = followResend("a");
    resend.givenBack();
    expect(() => resend.send({ text: "x" })).not.toThrow();
    expect(demoLimitText(held.limit, { held: true, stored: false }).body).toContain("fikk ikke lagret");
  });

  it("is kept per conversation, and gone once cleared or at logout", () => {
    saveHeld("a", held);
    saveHeld("b", { ...held, text: "Og så?" });
    window.localStorage.setItem("annet", "1");
    expect(readHeld("a")).toEqual(held);
    clearHeld("a");
    expect(readHeld("a")).toBeNull();
    clearAllHeld();
    expect(readHeld("b")).toBeNull();
    expect(window.localStorage.getItem("annet")).toBe("1");
  });

  it("goes back into the input without losing what is written there", () => {
    expect(withRestored("", "Hva nå?")).toBe("Hva nå?");
    expect(withRestored("og dette", "Hva nå?")).toBe("Hva nå?\nog dette");
    expect(withRestored("Hva nå? Og mer", "Hva nå?")).toBe("Hva nå? Og mer");
    // A photo without words brings nothing to write.
    expect(withRestored("og dette", "")).toBe("og dette");
  });

  it("ignores what isn't a kept question", () => {
    window.localStorage.setItem("matteo:usendt:a", "{oops");
    window.localStorage.setItem("matteo:usendt:b", JSON.stringify({ text: 3 }));
    expect(readHeld("a")).toBeNull();
    expect(readHeld("b")).toBeNull();
  });
});
