import { describe, expect, it } from "vitest";
import { closingsNote, earlierClosings } from "./closings";

const luke = (closed: boolean) => ({ kind: "luke", gap: "l", answer: "2*x", latex: "2x", verdict: "ok", ...(closed ? { closed: true } : {}) }) as never;

describe("the closings of earlier tasks", () => {
  it("are the tutor's answers after a gap answer that finished a task, newest last", () => {
    const messages = [
      { role: "user" as const, content: "Svaret mitt i luka: 2*x", ui: [luke(true)] },
      { role: "assistant" as const, content: "Produktregelen: deriver én faktor om gangen.", ui: [] },
      { role: "user" as const, content: "Svaret mitt i luka: x", ui: [luke(false)] },
      { role: "assistant" as const, content: "Nesten.", ui: [] },
      { role: "user" as const, content: "Svaret mitt i luka: 3", ui: [luke(true)] },
    ];
    expect(earlierClosings(messages)).toEqual(["Produktregelen: deriver én faktor om gangen."]);
    expect(closingsNote(earlierClosings(messages))).toMatch(/«Produktregelen: deriver én faktor om gangen\.»/);
    expect(closingsNote([])).toBeNull();
  });
});
