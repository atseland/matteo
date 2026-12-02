import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { createDemoModels, demoEnabled, takeDemoAnswer } from "@/lib/ai/demo";
import { friendlyModelError, toPiMessages } from "@/lib/ai/messages";
import { createUserModels, getProviderOption, resolveChatModel } from "@/lib/ai/providers";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "@/lib/ai/tools";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { AI_NOT_CONNECTED, type ChatUIMessage } from "@/lib/chat-types";
import { getUser, jsonError, rateLimited, readJsonWithLimit } from "@/lib/http";
import { assembleContext, ROLE_LABELS, unitTitle, type Retrieved } from "@/lib/rag/context";
import { retrieve } from "@/lib/rag/retrieve";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getConversation,
  insertMessage,
  recentMessages,
  setTitleIfDefault,
  touchConversation,
} from "@/lib/repo/conversations";
import { getImage } from "@/lib/repo/images";
import { describePointer, marker, type Figure, type MessageUi, type Pointer } from "@/lib/ui-types";
import { sanitizeText, validateMessageLength } from "@/lib/validation";

const CHAT_RATE_LIMIT = Number(process.env.CHAT_RATE_LIMIT ?? "60");
const IMAGE_ONLY_PROMPT = "Analyser dette matematiske arbeidet.";
const MAX_BODY_BYTES = 64 * 1024;

const NOTHING_FOUND: Retrieved = { units: [], concepts: [], videos: [] };

/** The tutor can answer without curriculum context, so a failing search shouldn't fail the answer. */
async function retrieveSafely(text: string): Promise<Retrieved> {
  try {
    return await retrieve(text);
  } catch (error) {
    console.error("[chat] retrieval failed:", error);
    return NOTHING_FOUND;
  }
}

const partSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  data: z.unknown().optional(),
});

/** The client sends only the newest message; history is read from the database. */
const requestSchema = z.object({
  conversationId: z.uuid(),
  message: z.object({
    role: z.literal("user"),
    parts: z.array(partSchema).max(20),
  }),
});

/** What the student pointed at in the conversation (a formula, or a marked point on a graph). */
const pointerSchema = z.union([
  z.object({ kind: z.literal("pointer"), target: z.literal("formula"), latex: z.string().min(1).max(500) }),
  z.object({
    kind: z.literal("pointer"),
    target: z.literal("point"),
    figure: z.string().regex(/^[a-z0-9-]{1,20}$/),
    label: z.string().min(1).max(40),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
]);

/** Error whose message is safe to show the student. */
class UserFacingError extends Error {}

export async function POST(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const body = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (body === "too_large") return jsonError(413, "Meldingen er for stor.");
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Ugyldig forespørsel.");
  const { conversationId, message } = parsed.data;

  const limit = await checkRateLimit(`chat:${user.id}`, CHAT_RATE_LIMIT);
  if (!limit.allowed) {
    return rateLimited(
      limit.retryAfterSeconds,
      `Du har sendt mange meldinger. Prøv igjen om ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
    );
  }

  const conversation = await getConversation(user.id, conversationId);
  if (!conversation) return jsonError(404, "Fant ikke samtalen.");

  const rawText = message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("");
  const imagePart = message.parts.find((p) => p.type === "data-image");
  const imageId = imagePart ? z.uuid().safeParse(imagePart.data).data : undefined;
  if (imagePart && !imageId) return jsonError(400, "Ugyldig bilde.");
  const userText = sanitizeText(rawText).trim();
  const pointerPart = message.parts.find((p) => p.type === "data-pointer");
  const pointer: Pointer | undefined = pointerPart ? pointerSchema.safeParse(pointerPart.data).data : undefined;
  if (pointerPart && !pointer) return jsonError(400, "Ugyldig peking.");

  const lengthError = validateMessageLength(userText);
  if (lengthError) return jsonError(400, lengthError);

  // Images are referenced by id and must belong to the user; the server loads the bytes.
  const image = imageId ? await getImage(user.id, imageId) : null;
  if (imageId && !image) return jsonError(404, "Fant ikke bildet.");
  if (!userText && !image) return jsonError(400, "Meldingen er tom.");

  let models = createUserModels(user.id);
  let model = await resolveChatModel(user.id, models);
  // A student without an AI account of their own gets the demo tutor, if the server offers it.
  const demo = !model && demoEnabled();
  if (demo) ({ models, model } = createDemoModels());
  if (!model) {
    return jsonError(
      409,
      "Koble til en AI-leverandør under Innstillinger før du starter.",
      { code: AI_NOT_CONNECTED }
    );
  }
  if (image && !model.input.includes("image")) {
    return jsonError(
      400,
      `${model.name} kan ikke lese bilder. Velg en annen modell under Innstillinger.`
    );
  }

  if (demo) {
    const allowance = await takeDemoAnswer(user.id);
    if (!allowance.allowed) {
      return rateLimited(
        allowance.retryAfterSeconds,
        "Du har brukt dagens svar i demoen. Logg inn med ChatGPT under Innstillinger for å fortsette, eller kom tilbake i morgen."
      );
    }
  }

  const promptText = userText || IMAGE_ONLY_PROMPT;
  await insertMessage({
    conversationId,
    role: "user",
    content: promptText,
    imageId: image?.id ?? null,
    ui: pointer ? [pointer] : [],
  });
  await setTitleIfDefault(conversationId, userText || "Bildeanalyse");

  const recent = await recentMessages(conversationId, 10);
  // The model reads what the student pointed at as part of the question.
  const history = recent.map((m) => {
    const pointed = m.ui.find((u): u is Pointer => u.kind === "pointer");
    return { role: m.role, content: pointed ? `${m.content}\n\n${describePointer(pointed)}` : m.content };
  });
  const figures = new Map(
    recent.flatMap((m) => m.ui).filter((u): u is Figure => u.kind === "figure").map((f) => [f.id, f])
  );
  const retrieved = userText ? await retrieveSafely(userText) : NOTHING_FOUND;
  const { system, messages } = assembleContext(retrieved, history, {
    mode: image ? "image" : "text",
  });
  const sources = retrieved.units.map((u) => ({
    id: u.id,
    title: unitTitle(u),
    kind: ROLE_LABELS[u.role],
    url: u.sourceUrl,
  }));
  const providerName = getProviderOption(model.provider)?.name ?? model.provider;
  const modelLabel = `${model.provider}/${model.id}`;

  const stream = createUIMessageStream<ChatUIMessage>({
    async execute({ writer }) {
      writer.write({ type: "data-model", data: modelLabel });
      if (sources.length > 0) writer.write({ type: "data-sources", data: sources });

      const textId = randomUUID();
      let answer = "";
      let started = false;
      let failure: string | undefined;

      const emit = (delta: string) => {
        if (!delta) return;
        if (!started) {
          writer.write({ type: "text-start", id: textId });
          started = true;
        }
        answer += delta;
        writer.write({ type: "text-delta", id: textId, delta });
      };

      // What the tools put into this answer, kept with it.
      const ui: MessageUi[] = [];
      const turn: TurnContext = {
        subject: "r1",
        conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
        answerText: () => answer,
        figures,
        videos: new Map(retrieved.videos.map((v) => [v.url, v])),
        drawn: 0,
        place(item) {
          ui.push(item);
          if (item.kind === "figure") writer.write({ type: "data-figure", id: item.id, data: item });
          else writer.write({ type: "data-video", id: item.id, data: item });
          emit(`\n\n${marker(item)}\n\n`);
        },
        highlight(h) {
          writer.write({ type: "data-pek", data: h, transient: true });
        },
      };

      let casCalls = 0;
      try {
        const result = await runTutorTurn({
          tools: TUTOR_TOOLS,
          runTool: (call, casCallsSoFar) => runTutorTool(call, turn, casCallsSoFar),
          models,
          model,
          systemPrompt: system,
          messages: toPiMessages(
            messages,
            model,
            image ? { data: image.data, mimeType: image.mime_type } : undefined
          ),
          signal: request.signal,
          onText: emit,
          onCasCalls: (count) => writer.write({ type: "data-cas", id: "cas", data: count }),
        });
        failure = result.failure;
        casCalls = result.casCalls;
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      } finally {
        // Keep a partial answer, but mark it so it isn't mistaken for a complete one.
        if (failure && answer) emit("\n\n*[Svaret ble avbrutt.]*");
        if (started) {
          writer.write({ type: "text-end", id: textId });
          await insertMessage({
            conversationId,
            role: "assistant",
            content: answer,
            sources,
            model: modelLabel,
            casCalls,
            ui,
          });
        }
        await touchConversation(conversationId);
      }

      if (failure) {
        console.error(`[chat] ${model.provider}/${model.id} failed:`, failure);
        throw new UserFacingError(
          demo
            ? "Demoen svarer ikke akkurat nå. Prøv igjen om litt, eller logg inn med ChatGPT under Innstillinger."
            : friendlyModelError(failure, providerName)
        );
      }
    },
    onError(error) {
      return error instanceof UserFacingError
        ? error.message
        : "Noe gikk galt. Prøv igjen.";
    },
  });

  return createUIMessageStreamResponse({ stream });
}
