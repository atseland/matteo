import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDraftPrefetcher } from "./draft-prefetch";

describe("the draft sent ahead", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("goes once the typing pauses, trimmed, and not twice", () => {
    const send = vi.fn();
    const p = createDraftPrefetcher({ send, pauseMs: 400 });
    p.draft("Hva er");
    vi.advanceTimersByTime(200);
    p.draft("Hva er kjerne");
    vi.advanceTimersByTime(200);
    p.draft("Hva er kjerneregelen? ");
    vi.advanceTimersByTime(399);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledExactlyOnceWith("Hva er kjerneregelen?");
    p.draft("Hva er kjerneregelen?");
    vi.advanceTimersByTime(1000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("skips short drafts, and a send (an empty input) stops the one waiting", () => {
    const send = vi.fn();
    const p = createDraftPrefetcher({ send, pauseMs: 400 });
    p.draft("ln x");
    vi.advanceTimersByTime(1000);
    p.draft("Hva er en vektor?");
    p.draft("");
    vi.advanceTimersByTime(1000);
    p.draft("Hva er en grenseverdi?");
    p.cancel();
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
  });
});
