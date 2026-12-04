import type {
  Api,
  AssistantMessage,
  ImageContent,
  Message as PiMessage,
  Model,
  TextContent,
} from "@earendil-works/pi-ai";
import type { Message } from "@/lib/rag/context";
import { describeGapAnswer } from "@/lib/board/server/answer";
import { describePointer, MARKER, type Board, type BoardLine, type Figure, type BoardPointingUi, type GapAnswerUi, type MessageUi, type Pointer, type PracticeTaskUi, type ReadingUi, type Video } from "@/lib/ui-types";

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

/**
 * A line's status as the model reads it. For «riktig», only what the CAS confirmed: the check, not the line as drawn.
 * A riktig line without a check (stored before checks were kept) has no badge on screen, so none is claimed.
 */
const statusText = (l: BoardLine) => {
  if (l.status === "din_tur") return "elevens tur; \\square er hullet eleven fyller";
  if (l.status === "riktig" && l.check) return `merket «Riktig»; CAS bekreftet kontrollen ${l.check}, som eleven ser ved merket`;
  return undefined;
};

/**
 * The board as the model reads it in the history: every line with its number, status and marks, so the tutor knows
 * what the student sees beside the conversation and what «linje 3» means.
 */
export function describeBoard(b: Board): string {
  const lines = b.lines.map((l, i) => {
    const n = i + 1;
    const notes = [statusText(l), l.note && `notat: «${l.note}»`].filter(Boolean).join("; ");
    const marks = b.marks
      .filter((m) => m.line === n)
      .map((m) => `tusj ${m.start !== undefined ? `over $${l.latex.slice(m.start, m.end)}$` : "over hele linjen"}: «${m.label}»`);
    return `linje ${n}: $${l.latex}$${notes ? ` (${notes})` : ""}${marks.length ? `; ${marks.join("; ")}` : ""}`;
  });
  const band = b.graph?.band;
  const graph = b.graph
    ? `graf på tavla: ${describeFigure(b.graph).replace(/^\[GRAF vist, id [^:]+: /, "").replace(/\]$/, "")}${
        band ? `; tusj over x fra ${band.from} til ${band.to}${band.label ? ` («${band.label}»)` : ""}` : ""
      }`
    : "";
  const head = `[TAVLE ${b.id} ved siden av samtalen${b.title ? `, «${b.title}»` : ""}${b.step ? `, steg ${b.step.n} av ${b.step.of}` : ""}:`;
  return [head, ...lines, graph].filter(Boolean).join("\n").concat("]");
}

const describeVideo = (v: Video) => `[VIDEO vist: «${v.title}» fra NDLA-siden «${v.page}»]`;

/**
 * A stored message as the model reads it in the history. Answers carry [[figur:id]] and [[video:id]] markers where a
 * graph or a video was shown; the model doesn't know them, and without them it later denies having drawn or shown
 * anything. They are replaced by what the student saw. What the student pointed at is read as part of the question.
 */
export function historyContent(message: { content: string; ui: MessageUi[] }): string {
  const ui = message.ui ?? [];
  const kinds = { figur: "figure", video: "video", tavle: "board" } as const;
  const content = message.content.replace(MARKER, (_, kind: keyof typeof kinds, id: string) => {
    const item = ui.find((u): u is Figure | Video | Board => u.kind === kinds[kind] && u.id === id);
    if (!item) return "";
    return item.kind === "figure" ? describeFigure(item) : item.kind === "video" ? describeVideo(item) : describeBoard(item);
  });
  const pointed = ui.find((u): u is Pointer => u.kind === "pointer");
  const gap = ui.find((u): u is GapAnswerUi => u.kind === "luke");
  const practice = ui.find((u): u is PracticeTaskUi => u.kind === "oving");
  const dropped = gap?.dropped
    ? "\n[Tavla: stegene som ventet bak «Neste» er tatt bort, fordi eleven svarte riktig på oppgaven før de ble vist. Tavla står slik den var ved stoppet, med svaret.]"
    : "";
  const withGap = gap
    ? `${content}\n\n${describeGapAnswer(gap.gap, gap.answer, gap.verdict, gap.closed, gap.part)}${dropped}`
    : practice
      ? `${content}\n\n${practice.block}`
      : content;
  // What the student pointed at on the board v2, as the server wrote it from the stored board.
  // The reading of the student's photo, as the student approved it, with what code found.
  const reading = ui.find((u): u is ReadingUi => u.kind === "avlesning");
  const withReading = reading ? `${withGap}\n\n${reading.block}` : withGap;
  const board = ui.find((u): u is BoardPointingUi => u.kind === "peking");
  if (board) return `${withReading}\n\n${board.block}`;
  return pointed ? `${withReading}\n\n${describePointer(pointed)}` : withReading;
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

    // What the app adds (the curriculum) goes as text parts of its own, after the student's text.
    const appParts: TextContent[] = (message.appParts ?? []).map((text) => ({ type: "text", text }));
    if (image && i === lastUserIndex) {
      const content: (TextContent | ImageContent)[] = [
        { type: "image", data: image.data.toString("base64"), mimeType: image.mimeType },
        { type: "text", text: message.content },
        ...appParts,
      ];
      return { role: "user", content, timestamp: now };
    }
    if (appParts.length) {
      const own: TextContent[] = message.content ? [{ type: "text", text: message.content }] : [];
      return { role: "user", content: [...own, ...appParts], timestamp: now };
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
