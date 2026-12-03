import { describe, expect, it } from "vitest";
import { AnswerClock } from "./answer-clock";

describe("AnswerClock", () => {
  it("marks each stage once, in ms from the request", () => {
    const clock = new AnswerClock(1000);
    expect(clock.mark("modelRequest", 1250.4)).toBe(250);
    expect(clock.mark("modelRequest", 1900)).toBe(250);
    clock.mark("firstToken", 3000);
    expect(clock.at("firstToken")).toBe(2000);
    // Before the request, it is 0.
    expect(clock.mark("retrievalStart", 900)).toBe(0);
  });

  it("takes a time measured elsewhere, unless the stage is marked", () => {
    const clock = new AnswerClock(0);
    clock.record("firstStep", 4321.6);
    clock.record("firstStep", 10);
    clock.record("firstText", undefined);
    clock.record("done", Number.NaN);
    expect(clock.summary()).toEqual({ firstStep: 4322 });
  });

  it("logs numbers and the search's codes only, in stage order", () => {
    const clock = new AnswerClock(0);
    clock.mark("done", 9000);
    clock.mark("retrievalStart", 5);
    clock.retrieval({ mode: "lexical", embedding: "late", embedMs: 600, dbMs: 20 });
    const line = clock.log({ board: true, inputTokens: 100 });
    expect(line.startsWith("[tid] ")).toBe(true);
    const logged = JSON.parse(line.slice(6));
    expect(Object.keys(logged)).toEqual(["retrievalStart", "done", "search", "board", "inputTokens"]);
    expect(logged.search).toEqual({ mode: "lexical", embedding: "late", embedMs: 600, dbMs: 20 });
  });
});
