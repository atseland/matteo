import type {
  Api,
  AssistantMessage,
  ImageContent,
  Message as PiMessage,
  Model,
  TextContent,
} from "@earendil-works/pi-ai";
import type { Message } from "@/lib/rag/context";
import { describePointer, MARKER, type Figure, type MessageUi, type Pointer, type Video } from "@/lib/ui-types";

/** A graph as the model reads it in the history. The id lets it point at the graph again with `pek`. */
function describeFigure(f: Figure): string {
  const curves = f.curves.map((c) => `${c.label}(x) = ${c.expression}`).join(", ");
  const points = f.points.map((p) => `${p.label} (${p.x}, ${p.y})${p.open ? " åpent" : ""}`).join(", ");
  const lines = f.lines.map((l) => `${l.axis} = ${l.value}`).join(", ");
  return [
    `[GRAF vist, id ${f.id}${f.title ? `, «${f.title}»` : ""}: ${curves}`,
    `x fra ${f.x[0]} til ${f.x[1]}`,
    points && `punkter: ${points}`,
    lines && `linjer: ${lines}`,
  ]
    .filter(Boolean)
    .join("; ")
    .concat("]");
}

const describeVideo = (v: Video) => `[VIDEO vist: «${v.title}» fra NDLA-siden «${v.page}»]`;

/**
 * A stored message as the model reads it in the history. Answers carry [[figur:id]] and [[video:id]] markers where a
 * graph or a video was shown; the model doesn't know them, and without them it later denies having drawn or shown
 * anything. They are replaced by what the student saw. What the student pointed at is read as part of the question.
 */
export function historyContent(message: { content: string; ui: MessageUi[] }): string {
  const ui = message.ui ?? [];
  const content = message.content.replace(MARKER, (_, kind: string, id: string) => {
    const item = ui.find((u): u is Figure | Video => u.kind === (kind === "figur" ? "figure" : "video") && u.id === id);
    if (!item) return "";
    return item.kind === "figure" ? describeFigure(item) : describeVideo(item);
  });
  const pointed = ui.find((u): u is Pointer => u.kind === "pointer");
  return pointed ? `${content}\n\n${describePointer(pointed)}` : content;
}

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
