import { describe, expect, it } from "vitest";
import { extendSystemPrompt, openSession, type TutorExtension } from "./extension";

const ext: TutorExtension<{ n: number }, string> = {
  name: "x",
  systemSection: () => "## X",
  turnContext: (s) => `[X] ${s.n}`,
  onMessageEnd: async () => undefined,
};

describe("tutor extensions", () => {
  it("leave the system prompt as it is without a section, and put each section after it", () => {
    const prompt = "Du er en lærer.";
    expect(extendSystemPrompt(prompt, [])).toBe(prompt);
    const session = openSession(ext, { state: { n: 1 }, emit: () => {}, userId: "u", conversationId: "c" });
    expect(extendSystemPrompt(prompt, [session])).toBe("Du er en lærer.\n\n## X");
    expect(session.turnContext()).toBe("[X] 1");
  });
});
