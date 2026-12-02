import { describe, it, expect } from "vitest";
import { assembleContext, type Message } from "./context";
import type { SearchResult } from "./search";

const mockChunk: SearchResult = {
  id: "chunk-1",
  subject: "R1",
  chapter: "Kap2",
  topic: "Derivasjon",
  content_type: "theory",
  content: "Kjerneregelen: $h'(x) = f'(g(x)) \\cdot g'(x)$",
  competency_goals: [],
  exam_metadata: null,
  similarity: 0.85,
  rrf_score: 0.033,
};

const mockExamChunk: SearchResult = {
  ...mockChunk,
  id: "chunk-2",
  content_type: "exam_question",
  exam_metadata: { year: 2024, semester: "V", part: 1, calculator: false },
};

describe("assembleContext", () => {
  it("includes system prompt with Norwegian instructions", () => {
    const { system } = assembleContext([mockChunk], []);
    expect(system).toContain("Mattelæreren");
    expect(system).toContain("norsk");
    expect(system).toContain("LaTeX");
  });

  it("includes chunk content in context", () => {
    const { system } = assembleContext([mockChunk], []);
    expect(system).toContain("Kjerneregelen");
    expect(system).toContain("Kap2: Derivasjon");
  });

  it("includes exam metadata for exam chunks", () => {
    const { system } = assembleContext([mockExamChunk], []);
    expect(system).toContain("Eksamen");
    expect(system).toContain("2024");
  });

  it("trims conversation history to maxHistoryMessages", () => {
    const history: Message[] = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Message ${i}`,
    }));

    const { messages } = assembleContext([], history, { maxHistoryMessages: 10 });
    expect(messages.length).toBe(10);
    expect(messages[0].content).toBe("Message 10");
  });

  it("never starts the history with an assistant message", () => {
    const history: Message[] = Array.from({ length: 11 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Message ${i}`,
    }));
    // The last 10 would start with "Message 1" (assistant).
    const { messages } = assembleContext([], history, { maxHistoryMessages: 10 });
    expect(messages[0]).toEqual({ role: "user", content: "Message 2" });
  });

  it("uses the image prompt in image mode", () => {
    const { system } = assembleContext([mockChunk], [], { mode: "image" });
    expect(system).toContain("lastet opp et bilde");
    expect(system).toContain("Kjerneregelen");
  });

  it("asks for no citations when there is no context", () => {
    const { system } = assembleContext([], []);
    expect(system).toContain("Ikke oppgi kilder");
    expect(system).not.toContain("[Kap X: Tema]");
  });
});
