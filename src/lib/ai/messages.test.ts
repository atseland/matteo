import type { Api, Model } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { friendlyModelError, toPiMessages } from "./messages";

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
