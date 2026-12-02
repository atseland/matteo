import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { after } from "next/server";
import { z } from "zod";
import { CAS_TOOL_NAME } from "@/lib/ai/cas-tool";
import { createDemoModels, demoEnabled, takeDemoAnswer } from "@/lib/ai/demo";
import { friendlyModelError, historyContent, toPiMessages } from "@/lib/ai/messages";
import { createUserModels, getProviderOption, resolveChatModel } from "@/lib/ai/providers";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "@/lib/ai/tools";
import { startTurn } from "@/lib/ai/turns";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { AI_NOT_CONNECTED, isAnswering, MAX_MESSAGE_LENGTH, type ChatUIMessage } from "@/lib/chat-types";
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
  type MessageSource,
} from "@/lib/repo/conversations";
import { getImage } from "@/lib/repo/images";
import { getTutorName } from "@/lib/repo/settings";
import { marker, type Figure, type MessageUi, type Pointer } from "@/lib/ui-types";
import { sanitizeText, validateMessageLength } from "@/lib/validation";

const CHAT_RATE_LIMIT = Number(process.env.CHAT_RATE_LIMIT ?? "60");
const IMAGE_ONLY_PROMPT = "Analyser dette matematiske arbeidet.";
const MAX_BODY_BYTES = 64 * 1024;

const NOTHING_FOUND: Retrieved = { units: [], concepts: [], videos: [] };

/** What the student sees next to the waiting dots while a tool runs. Tools not listed are too quick to mention. */
const TOOL_STATUS: Record<string, string> = {
  [CAS_TOOL_NAME]: "Regner med CAS",
  fagstoff: "Slår opp i pensum",
  begrep: "Slår opp begrepet",
  ovingsoppgaver: "Finner øvingsoppgaver",
  fasit: "Ser på løsningsforslaget",
  vis_graf: "Tegner graf",
  vis_video: "Finner videoen",
};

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

/**
 * The client sends only the newest message; history is read from the database. `retry` answers the latest stored
 * message again: it is the student's, and the tutor never answered it (a failure, or a server that went away).
 */
const requestSchema = z.union([
  z.object({
    conversationId: z.uuid(),
    message: z.object({
      role: z.literal("user"),
      parts: z.array(partSchema).max(20),
    }),
  }),
  z.object({ conversationId: z.uuid(), retry: z.literal(true) }),
]);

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
  const { conversationId } = parsed.data;

  const limit = await checkRateLimit(`chat:${user.id}`, CHAT_RATE_LIMIT);
  if (!limit.allowed) {
    return rateLimited(
      limit.retryAfterSeconds,
      `Du har sendt mange meldinger. Prøv igjen om ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
    );
  }

  const conversation = await getConversation(user.id, conversationId);
  if (!conversation) return jsonError(404, "Fant ikke samtalen.");

  // One answer at a time per conversation, also when the student writes from the phone while the laptop waits.
  const [last] = await recentMessages(conversationId, 1);
  if (isAnswering(conversation, last)) {
    return jsonError(409, `${await getTutorName(user.id)} svarer fortsatt på forrige melding. Vent til svaret er ferdig.`);
  }

  let userText: string;
  let imageId: string | undefined;
  let pointer: Pointer | undefined;
  if ("retry" in parsed.data) {
    if (last?.role !== "user") return jsonError(409, "Meldingen er allerede besvart.");
    imageId = last.image_id ?? undefined;
    userText = imageId && last.content === IMAGE_ONLY_PROMPT ? "" : last.content;
    pointer = last.ui.find((u): u is Pointer => u.kind === "pointer");
  } else {
    const { message } = parsed.data;
    const rawText = message.parts
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("");
    const imagePart = message.parts.find((p) => p.type === "data-image");
    imageId = imagePart ? z.uuid().safeParse(imagePart.data).data : undefined;
    if (imagePart && !imageId) return jsonError(400, "Ugyldig bilde.");
    userText = sanitizeText(rawText).trim();
    const pointerPart = message.parts.find((p) => p.type === "data-pointer");
    pointer = pointerPart ? pointerSchema.safeParse(pointerPart.data).data : undefined;
    if (pointerPart && !pointer) return jsonError(400, "Ugyldig peking.");
  }

  const lengthError = validateMessageLength(userText, MAX_MESSAGE_LENGTH);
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
        allowance.scope === "everyone"
          ? "Demoen har brukt opp dagens svar for alle. Logg inn med ChatGPT under Innstillinger for å fortsette, eller kom tilbake i morgen."
          : "Du har brukt dagens svar i demoen. Logg inn med ChatGPT under Innstillinger for å fortsette, eller kom tilbake i morgen."
      );
    }
  }

  if (!("retry" in parsed.data)) {
    await insertMessage({
      conversationId,
      role: "user",
      content: userText || IMAGE_ONLY_PROMPT,
      imageId: image?.id ?? null,
      ui: pointer ? [pointer] : [],
    });
    await setTitleIfDefault(conversationId, userText || "Bildeanalyse");
  }

  const providerName = getProviderOption(model.provider)?.name ?? model.provider;
  const modelLabel = `${model.provider}/${model.id}`;
  const chatModel = model;
  const chatModels = models;

  // The answer belongs to the conversation, not to this request: it is written to the end and saved even if the
  // student reloads or closes the laptop (request.signal is deliberately not used). Only an explicit stop
  // (POST /api/chat/stop) aborts it; see src/lib/ai/turns.ts. `after` keeps the work alive past the response.
  const turnControl = startTurn(conversationId);
  let turnDone!: () => void;
  after(new Promise<void>((resolve) => (turnDone = resolve)));

  const stream = createUIMessageStream<ChatUIMessage>({
    async execute({ writer }) {
      // The writer drops parts once the browser has gone; guarded here too, so a write can never end the answer.
      const send: typeof writer.write = (part) => {
        try {
          writer.write(part);
        } catch {
          // The student left; the answer is still saved below.
        }
      };
      const status = (text: string) => send({ type: "data-status", data: text, transient: true });

      const textId = randomUUID();
      let answer = "";
      let started = false;
      let failure: string | undefined;
      let casCalls = 0;
      const sources: MessageSource[] = [];
      // What the tools put into this answer, kept with it.
      const ui: MessageUi[] = [];

      const emit = (delta: string) => {
        if (!delta) return;
        if (!started) {
          send({ type: "text-start", id: textId });
          started = true;
        }
        answer += delta;
        send({ type: "text-delta", id: textId, delta });
      };

      try {
        send({ type: "data-model", data: modelLabel });
        status(image ? "Leser bildet" : "Slår opp i pensum");
        const [retrieved, tutorName] = await Promise.all([
          userText ? retrieveSafely(userText) : NOTHING_FOUND,
          getTutorName(user.id),
        ]);
        if (!image) status("Tenker");

        const recent = await recentMessages(conversationId, 10);
        // Markers become what the student saw, and what the student pointed at is part of the question.
        const history = recent.map((m) => ({ role: m.role, content: historyContent(m) }));
        const figures = new Map(
          recent.flatMap((m) => m.ui).filter((u): u is Figure => u.kind === "figure").map((f) => [f.id, f])
        );
        const { system, messages } = assembleContext(retrieved, history, { mode: image ? "image" : "text", tutorName });
        sources.push(
          ...retrieved.units.map((u) => ({ id: u.id, title: unitTitle(u), kind: ROLE_LABELS[u.role], url: u.sourceUrl }))
        );
        if (sources.length > 0) send({ type: "data-sources", data: sources });

        const turn: TurnContext = {
          subject: "r1",
          conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
          answerText: () => answer,
          figures,
          videos: new Map(retrieved.videos.map((v) => [v.url, v])),
          drawn: 0,
          place(item) {
            ui.push(item);
            if (item.kind === "figure") send({ type: "data-figure", id: item.id, data: item });
            else send({ type: "data-video", id: item.id, data: item });
            emit(`\n\n${marker(item)}\n\n`);
          },
          highlight(h) {
            send({ type: "data-pek", data: h, transient: true });
          },
        };

        const result = await runTutorTurn({
          tools: TUTOR_TOOLS,
          runTool: async (call, casCallsSoFar) => {
            const label = TOOL_STATUS[call.name];
            if (label) status(label);
            try {
              return await runTutorTool(call, turn, casCallsSoFar);
            } finally {
              if (label) status(started ? "" : "Tenker");
            }
          },
          models: chatModels,
          model: chatModel,
          systemPrompt: system,
          messages: toPiMessages(
            messages,
            chatModel,
            image ? { data: image.data, mimeType: image.mime_type } : undefined
          ),
          signal: turnControl.signal,
          onText: (delta) => {
            if (!started) status("");
            emit(delta);
          },
          onCasCalls: (count) => send({ type: "data-cas", id: "cas", data: count }),
        });
        failure = result.failure;
        casCalls = result.casCalls;
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      } finally {
        // Keep a partial answer, but mark it so it isn't mistaken for a complete one.
        if (answer && turnControl.signal.aborted) emit("\n\n*[Du stoppet svaret her.]*");
        else if (answer && failure) emit("\n\n*[Svaret ble avbrutt.]*");
        try {
          if (started) {
            send({ type: "text-end", id: textId });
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
        } finally {
          // Ends the turn for clients that wait for it (isAnswering), however it ended.
          await touchConversation(conversationId).catch((error) => console.error("[chat] touch failed:", error));
          turnControl.end();
          turnDone();
        }
      }

      if (failure && !turnControl.signal.aborted) {
        console.error(`[chat] ${chatModel.provider}/${chatModel.id} failed:`, failure);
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
