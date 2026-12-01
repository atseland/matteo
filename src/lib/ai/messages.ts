import type {
  Api,
  AssistantMessage,
  ImageContent,
  Message as PiMessage,
  Model,
  TextContent,
} from "@earendil-works/pi-ai";
import type { Message } from "@/lib/rag/context";

const EMPTY_USAGE: AssistantMessage["usage"] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * Convert stored conversation history into pi messages. Earlier assistant
 * turns are replayed as plain text, attributed to the current model, which pi
 * accepts across providers. An image, if any, is attached to the last user
 * message only.
 */
export function toPiMessages(
  history: Message[],
  model: Model<Api>,
  image?: { data: Buffer; mimeType: string }
): PiMessage[] {
  const lastUserIndex = history.findLastIndex((m) => m.role === "user");
  const now = Date.now();

  return history.map((message, i): PiMessage => {
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: [{ type: "text", text: message.content }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: EMPTY_USAGE,
        stopReason: "stop",
        timestamp: now,
      };
    }

    if (image && i === lastUserIndex) {
      const content: (TextContent | ImageContent)[] = [
        { type: "image", data: image.data.toString("base64"), mimeType: image.mimeType },
        { type: "text", text: message.content },
      ];
      return { role: "user", content, timestamp: now };
    }

    return { role: "user", content: message.content, timestamp: now };
  });
}

/** Map provider errors to something a student can act on. */
export function friendlyModelError(message: string | undefined, providerName: string): string {
  const text = message ?? "";
  if (/401|403|unauthori[sz]ed|invalid.*(api key|token)|expired|refresh/i.test(text)) {
    return `Tilkoblingen til ${providerName} fungerer ikke lenger. Koble til på nytt under Innstillinger.`;
  }
  if (/429|rate limit|quota|usage limit|insufficient/i.test(text)) {
    return `${providerName} avviste forespørselen fordi kvoten eller grensen din er nådd. Prøv igjen senere, eller bytt modell under Innstillinger.`;
  }
  return `Modellen svarte med en feil. Prøv igjen, eller bytt modell under Innstillinger.`;
}
