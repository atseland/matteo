import type { Api, Model } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import type { Board, Figure, Video } from "@/lib/ui-types";
import { friendlyModelError, historyContent, toPiMessages } from "./messages";

const model = { id: "gpt-test", provider: "openai", api: "openai-responses" } as unknown as Model<Api>;

describe("toPiMessages", () => {
  const history = [
    { role: "user" as const, content: "Hva er 2+2?" },
    { role: "assistant" as const, content: "4" },
    { role: "user" as const, content: "Se på bildet" },
  ];

  it("converts history to pi user and assistant messages", () => {
    const messages = toPiMessages(history, model);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[0]).toMatchObject({ role: "user", content: "Hva er 2+2?" });
    expect(messages[1]).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "4" }],
      provider: "openai",
      model: "gpt-test",
      stopReason: "stop",
    });
  });

  it("attaches the image to the last user message only", () => {
    const messages = toPiMessages(history, model, {
      data: Buffer.from("png-bytes"),
      mimeType: "image/png",
    });
    expect(messages[0].content).toBe("Hva er 2+2?");
    expect(messages[2].content).toEqual([
      { type: "image", data: Buffer.from("png-bytes").toString("base64"), mimeType: "image/png" },
      { type: "text", text: "Se på bildet" },
    ]);
  });
});

describe("friendlyModelError", () => {
  it("asks the user to reconnect on auth errors", () => {
    expect(friendlyModelError("401 Unauthorized", "Google Gemini")).toMatch(/Koble til på nytt/);
    expect(friendlyModelError("invalid api key", "OpenRouter")).toMatch(/OpenRouter/);
  });

  it("explains quota errors", () => {
    expect(friendlyModelError("429 Too Many Requests", "ChatGPT")).toMatch(/kvoten/);
  });

  it("falls back to a generic message", () => {
    expect(friendlyModelError(undefined, "X")).toMatch(/Prøv igjen/);
  });
});

describe("historyContent", () => {
  const figure: Figure = {
    kind: "figure",
    id: "g1",
    x: [-1, 5],
    y: [-1, 25],
    curves: [{ label: "f", expression: "x^2", segments: [] }],
    points: [{ label: "bunnpunkt", x: 0, y: 0 }],
    lines: [],
  };
  const video: Video = { kind: "video", id: "v1", title: "Kjerneregelen", url: "https://ndla.no/v", page: "Derivasjon" };

  it("replaces graph and video markers with what the student saw", () => {
    const text = historyContent({
      content: "Se på grafen:\n\n[[figur:g1]]\n\nOg videoen:\n\n[[video:v1]]",
      ui: [figure, video],
    });
    expect(text).not.toContain("[[");
    expect(text).toContain("[GRAF vist, id g1: f(x) = x^2; x fra -1 til 5; punkter: bunnpunkt (0, 0)]");
    expect(text).toContain("[VIDEO vist: «Kjerneregelen» fra NDLA-siden «Derivasjon»]");
  });

  it("drops a marker whose item is missing", () => {
    expect(historyContent({ content: "A [[figur:g9]] B", ui: [] })).toBe("A  B");
  });

  it("adds what the student pointed at to the question", () => {
    const text = historyContent({
      content: "Hvorfor?",
      ui: [{ kind: "pointer", target: "formula", latex: "f'(x)=2x" }],
    });
    expect(text).toBe("Hvorfor?\n\n(Eleven peker på denne formelen i samtalen: $$f'(x)=2x$$)");
  });
});

describe("the board in the history", () => {
  const board: Board = {
    kind: "board",
    id: "t-1a2b",
    title: "Oppgave 3",
    lines: [
      { latex: "(u \\cdot v)' = u'v + uv'" },
      { latex: "u' = 2x", status: "riktig" },
      { latex: "f'(x) = 2x e^x + \\square", status: "din_tur" },
    ],
    marks: [{ line: 1, start: 21, end: 24, label: "Se her" }],
  };

  it("reads the board where the tutor wrote on it, line by line with statuses and marks", () => {
    const text = historyContent({ content: "Se tavla.\n\n[[tavle:t-1a2b]]\n\nI linje 3 er det din tur.", ui: [board] });
    expect(text).toContain("[TAVLE t-1a2b ved siden av samtalen, «Oppgave 3»:");
    expect(text).toContain("linje 1: $(u \\cdot v)' = u'v + uv'$; tusj over $uv'$: «Se her»");
    expect(text).toContain("linje 2: $u' = 2x$ (riktig, kontrollert med CAS)");
    expect(text).toContain("linje 3: $f'(x) = 2x e^x + \\square$ (elevens tur");
    expect(text).not.toContain("[[tavle");
  });

  it("reads what the student pointed at on the board", () => {
    const text = historyContent({
      content: "Hvorfor?",
      ui: [{ kind: "pointer", target: "board", board: "t-1a2b", line: 2, latex: "u' = 2x" }],
    });
    expect(text).toContain("(Eleven peker på tavla t-1a2b, linje 2: $$u' = 2x$$)");
  });
});
