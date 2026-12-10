import { randomUUID } from "node:crypto";
import type { ToolCall } from "@earendil-works/pi-ai";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { after } from "next/server";
import { z } from "zod";
import { createDemoModels, DEMO_DAILY_LIMIT, demoEnabled, takeDemoAnswer } from "@/lib/ai/demo";
import { friendlyModelError, historyContent, toPiMessages } from "@/lib/ai/messages";
import { createUserModels, CredentialsUnreadableError, getProviderOption, resolveChatModel } from "@/lib/ai/providers";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "@/lib/ai/tools";
import { startTurn } from "@/lib/ai/turns";
import { AnswerClock } from "@/lib/ai/answer-clock";
import { runTutorTurn, tutorSessionKey } from "@/lib/ai/tutor-turn";
import { openBoardSession, openGapKeys } from "@/lib/board/server/extension";
import type { BoardSecrets } from "@/lib/board/server/state";
import { boardV2Enabled, onlyActiveTools, tutorTools } from "@/lib/board/server/flag";
import { budgetedCas, casBudget, codeStepCas, type CasBudget } from "@/lib/board/server/budget";
import { giacCas } from "@/lib/board/server/giac";
import { BoardMovedError, boardAtStop, loadBoard, postgresBoardStore, saveBoardStep, stepIdAt, type MessageBoardStep } from "@/lib/board/server/store";
import { answerOverQueued } from "@/lib/board/server/over-queued";
import { closingsNote, earlierClosings } from "@/lib/board/server/closings";
import { answerGap, gapAsShown, gapProblem, MAX_GAP_ANSWER, type GapRefusal } from "@/lib/board/server/answer";
import {
  offerFor,
  PRACTICE_LABELS,
  practiceHistory,
  practiceOffer,
  practiceTask,
  offerCas,
  taskClosed,
  type PracticeOfferMade,
  type StoredPracticeTask,
} from "@/lib/board/server/practice";
import { kgMisconceptions } from "@/lib/board/server/candidates";
import { readPhoto } from "@/lib/board/server/reading";
import { messageWorkStep, workInMessage } from "@/lib/board/server/message-work";
import { MAX_READING_LINE, MAX_READING_LINES } from "@/lib/board/sheet";
import { cleanReadingLines, confirmProblem, confirmReading, PHOTO_UNREAD, photoReply } from "@/lib/board/server/student-work";
import type { BoardStep } from "@/lib/board/stream";
import { casToLatex } from "@/lib/math/cas-latex";
import { CAS_TOOL_NAME, MAX_CAS_CALLS } from "@/lib/ai/cas-tool";
import { describeError, describeModelFailure } from "@/lib/chat-log";
import {
  AI_NOT_CONNECTED,
  ALREADY_SENT,
  DEMO_USED_UP,
  MAX_MESSAGE_LENGTH,
  type ChatUIMessage,
  type DemoLimitInfo,
} from "@/lib/chat-types";
import { envInt } from "@/lib/env";
import { guestAnswerLimit } from "@/lib/guest/config";
import { resolveGraphPointer } from "@/lib/graph-pointer";
import { jsonError, rateLimited, readJsonWithLimit, requireUser } from "@/lib/http";
import { assembleContext, ROLE_LABELS, unitTitle, type Retrieved } from "@/lib/rag/context";
import { withQueryDeadline } from "@/lib/query-deadline";
import { retrieve } from "@/lib/rag/retrieve";
import { previousUnitIds, retrieveForTurn, type RetrievalPlan, type TurnRetrieval } from "@/lib/rag/turn-retrieval";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveBoardPointer } from "@/lib/board";
import {
  answerTimeoutMs,
  findBoard,
  getConversation,
  getImageMeta,
  hasImageMessage,
  insertMessage,
  recentMessages,
  releaseAnswer,
  startAnswer,
  reserveAnswer,
  setTitleIfDefault,
  touchConversation,
  type MessageSource,
  type ReserveResult,
} from "@/lib/repo/conversations";
import { getImage, type StoredImage } from "@/lib/repo/images";
import { getTutorName } from "@/lib/repo/settings";
import {
  marker,
  type BoardPointingUi,
  type Figure,
  type GapAnswerUi,
  type MessageUi,
  type Pointer,
  type PracticeOfferUi,
  type PracticeTaskUi,
  type ReadingUi,
  type Sentence,
} from "@/lib/ui-types";
import { resolveBoardPointing } from "@/lib/board/server/pointing";
import { sanitizeText, storable, validateMessageLength } from "@/lib/validation";
import { createWaitTracker } from "@/lib/wait-steps";

const CHAT_RATE_LIMIT = envInt("CHAT_RATE_LIMIT", 60, { min: 1 });
const IMAGE_ONLY_PROMPT = "Analyser dette matematiske arbeidet.";
const MAX_BODY_BYTES = 64 * 1024;

const NOTHING_FOUND: Retrieved = { units: [], concepts: [], videos: [] };

/** The tutor can answer without curriculum context, so a failing search shouldn't fail the answer. */
async function retrieveSafely(text: string, signal: AbortSignal, deadline: number): Promise<Retrieved> {
  // Stopped or out of time: nothing is searched, or paid for, any more, and the answer doesn't wait for the search.
  if (signal.aborted) return NOTHING_FOUND;
  const aborted = new Promise<Retrieved>((resolve) =>
    signal.addEventListener("abort", () => resolve(NOTHING_FOUND), { once: true })
  );
  try {
    // The searches in the database stop at the deadline too, even when one waits on a lock.
    return await Promise.race([withQueryDeadline(deadline, () => retrieve(text, { signal })), aborted]);
  } catch (error) {
    if (!signal.aborted) console.error(`[chat] retrieval failed: ${describeError(error)}`);
    return NOTHING_FOUND;
  }
}

/**
 * A photo is sent once: its id is the message's key. A phone that lost the connection and sends again must not post it
 * twice or pay for a second answer.
 */
const alreadySent = () => jsonError(409, "Bildet er allerede sendt til samtalen.", { code: ALREADY_SENT });

/** The answer could not be reserved: tell the student why, and when to try again where that helps. */
async function turnedAway(reason: Exclude<ReserveResult, { ok: true }>["reason"], userId: string) {
  switch (reason) {
    case "not_found":
      return jsonError(404, "Fant ikke samtalen.");
    case "busy":
      return jsonError(409, `${await getTutorName(userId)} svarer fortsatt på forrige melding. Vent til svaret er ferdig.`);
    case "user_limit":
      return rateLimited(10, "Du har flere svar på gang. Vent til et av dem er ferdig, så kan du sende neste melding.");
    case "global_limit":
      return Response.json(
        { error: "Det er mange som spør akkurat nå. Prøv igjen om et halvt minutt." },
        { status: 503, headers: { "Retry-After": "30" } }
      );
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
    point: z.number().int().min(0).max(100).optional(),
    message: z.uuid().optional(),
  }),
  z.object({
    kind: z.literal("pointer"),
    target: z.literal("curve"),
    figure: z.string().regex(/^[a-z0-9-]{1,20}$/),
    label: z.string().min(1).max(12),
    message: z.uuid().optional(),
  }),
  // On the board the client sends only which board, line or part (offsets) and graph spot; any content it sends is
  // dropped, and what the tutor reads is looked up in the board stored in this conversation.
  z.object({
    kind: z.literal("pointer"),
    target: z.literal("board"),
    board: z.string().regex(/^[a-z0-9-]{1,20}$/),
    line: z.number().int().min(1).max(40),
    start: z.number().int().min(0).max(1000).optional(),
    end: z.number().int().min(0).max(1000).optional(),
  }),
  z.object({
    kind: z.literal("pointer"),
    target: z.literal("board-graph"),
    board: z.string().regex(/^[a-z0-9-]{1,20}$/),
    label: z.string().min(1).max(60),
    x: z.number().finite(),
    y: z.number().finite(),
    point: z.number().int().min(0).max(100).optional(),
  }),
]);

/**
 * The student's answer to a gap on the board v2, written in the chat input: which gap and what was typed (the
 * fragment, the whole side or the whole equation); code reads it and checks it with the CAS.
 */
const gapAnswerSchema = z.object({
  gap: z.string().min(1).max(64),
  answer: z.string().min(1).max(MAX_GAP_ANSWER),
  /** The gap's instance, from the gap the student answered in: never a later gap with the same id. */
  key: z.string().min(1).max(64),
  /** The board's version the student's page showed: on a board that has moved on, the answer isn't graded. */
  version: z.number().int().nonnegative(),
  /** The id of the step that made the board the page showed (never used again, as a version can be), if known. */
  step: z.uuid().nullable(),
  /** The gap's line as the page read the answer into it (Giac with □), and the left side it goes on from. */
  source: z.string().min(1).max(2000).optional(),
  lhs: z.string().max(2000).nullable().optional(),
  /** The message as the student wrote it, which the tutor reads when the answer isn't graded. */
  text: z.string().min(1).max(MAX_MESSAGE_LENGTH),
});

/** The student takes the practice code offered after a finished task (board v2): which choice, and which offer. */
const practiceSchema = z.object({ choice: z.enum(["lignende", "vanskeligere"]), offer: z.uuid() });

/** The student approves the reading of a photo on the board v2, as corrected: which field, which reading, its lines. */
const readingSchema = z.object({
  field: z.string().regex(/^[a-z][a-z0-9]{0,11}$/),
  /** The reading's id: only the reading on the board now can be approved (not one an older tab shows). */
  reading: z.uuid(),
  lines: z.array(z.string().max(MAX_READING_LINE)).min(1).max(MAX_READING_LINES),
});

/**
 * The pointer as it is stored and read by the tutor. A pointer at the board or at a graph is resolved from what is
 * stored in the student's own conversation; null when it names nothing there.
 */
async function resolvePointer(userId: string, conversationId: string, sent: z.infer<typeof pointerSchema>): Promise<Pointer | null> {
  if (sent.target === "formula") return storable(sent);
  if (sent.target === "point" || sent.target === "curve") return resolveGraphPointer(userId, conversationId, storable(sent));
  const board = await findBoard(userId, conversationId, sent.board);
  return board ? resolveBoardPointer(board, sent) : null;
}

/** What a student in the demo can do when it stops: sign in with ChatGPT, or, for a guest, create an account. */
const demoWayOn = (guest: boolean) => (guest ? "lag en gratis konto" : "logg inn med ChatGPT under Innstillinger");

/** Why the demo has no answer left today, and what to do about it. */
function demoUsedUp(guest: boolean, scope: "student" | "guests" | "everyone" | undefined) {
  const what =
    scope === "everyone"
      ? "Demoen har brukt opp dagens svar for alle."
      : scope === "guests"
        ? "Gjestedemoen er brukt opp for i dag."
        : guest
          ? "Du har brukt dagens svar som gjest."
          : "Du har brukt dagens svar i demoen.";
  const way = demoWayOn(guest);
  return `${what} ${way[0].toUpperCase()}${way.slice(1)} for å fortsette, eller kom tilbake i morgen.`;
}

/**
 * The offer the student took, if it stands on the conversation's latest answer (only the session user's own) and the
 * board is still the one it was made for: with that board, and the task code made and checked for the choice when it
 * offered it (committed as it is: nothing is drawn again).
 */
async function takenOffer(
  userId: string,
  conversationId: string,
  sent: z.infer<typeof practiceSchema>
): Promise<{ offer: PracticeOfferUi; stored: Awaited<ReturnType<typeof loadBoard>>; task: StoredPracticeTask } | null> {
  const [[latest], stored] = await Promise.all([recentMessages(userId, conversationId, 1), loadBoard(userId, conversationId)]);
  const offer = latest?.role === "assistant" ? offerFor(latest.ui, sent.offer, sent.choice, stored.board.version) : null;
  const task = offer ? await practiceTask(userId, conversationId, offer.id, sent.choice, stored.board.version) : null;
  return offer && task ? { offer, stored, task } : null;
}

/** The status for a gap's answer that can't be used. */
const gapStatus = (refusal: GapRefusal) => (refusal.reason === "intern" ? 500 : refusal.reason === "endret" ? 409 : 400);

/** Error whose message is safe to show the student. */
class UserFacingError extends Error {}

export async function POST(request: Request) {
  // Where the answer's time goes, from the moment the request came in (logged as numbers only, below).
  const clock = new AnswerClock();
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  const guest = Boolean(user.isAnonymous);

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

  // Before "busy", so a repeat that comes while the first one is being answered is told it arrived. Checked again
  // once the answer is reserved, which is what decides.
  const sentImage =
    "message" in parsed.data
      ? z.uuid().safeParse(parsed.data.message.parts.find((p) => p.type === "data-image")?.data).data
      : undefined;
  const isRepeat = async () => Boolean(sentImage) && (await hasImageMessage(user.id, conversationId, sentImage!));
  if (await isRepeat()) return alreadySent();

  // One answer at a time per conversation, also when the student writes from the phone while the laptop waits. This
  // is only the quick answer; the reservation below is what decides.
  if (conversation.answering) return turnedAway("busy", user.id);

  let userText: string;
  let imageId: string | undefined;
  let pointer: Pointer | undefined;
  // An answer in a gap (board v2): checked and written on the board by code once the answer is reserved.
  let gapSent: z.infer<typeof gapAnswerSchema> | undefined;
  // The message was an answer in a gap, graded or not: the page hears which before anything else (data-vurdert).
  let gapAsked = false;
  let codeStep: BoardStep | undefined;
  let stepWrite: MessageBoardStep | undefined;
  // The gaps open before code's step with the message: one that step opened (a practice task's) is new to the answer.
  let gapsBefore: BoardSecrets | undefined;
  // What the tutor is told about the student's lines code put on the board from the message.
  let workNote: string | undefined;
  let gapUi: GapAnswerUi | undefined;
  // That answer was right, and a step on the way to the task's answer (u′ before f′), not the answer itself.
  let rightOnTheWay = false;
  let boardPointing: BoardPointingUi | undefined;
  // The student approves the reading of a photo (board v2): checked again and written on the board by code first.
  let readingSent: z.infer<typeof readingSchema> | undefined;
  let readingUi: ReadingUi | undefined;
  // The student takes «Prøv en lignende» (board v2): code puts a new task on the board first.
  let practiceSent: z.infer<typeof practiceSchema> | undefined;
  let practiceUi: PracticeTaskUi | undefined;
  // The answer in a gap closed the task: code offers one like it after the tutor's sentence.
  // The gap whose answer finished the task (or, trying an answer again, the one that did before).
  let closedGap: string | undefined;
  // A message that follows up on the previous answer (in a gap, approving a reading, pointing at the board v2).
  let followsUp = false;
  const [last] = "retry" in parsed.data ? await recentMessages(user.id, conversationId, 1) : [];
  if ("retry" in parsed.data) {
    if (last?.role !== "user") return jsonError(409, "Meldingen er allerede besvart.");
    imageId = last.image_id ?? undefined;
    userText = imageId && last.content === IMAGE_ONLY_PROMPT ? "" : last.content;
    pointer = last.ui.find((u): u is Pointer => u.kind === "pointer");
    followsUp = last.ui.some((u) => u.kind === "luke" || u.kind === "avlesning" || u.kind === "peking" || u.kind === "oving");
    // The answer being tried again followed a right answer that closed the task: the offer comes with it again.
    closedGap = last.ui.find((u): u is GapAnswerUi => u.kind === "luke" && u.closed === true)?.gap;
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
    // On the board v2: free pointing, resolved against the board as the named step left it (only the user's own).
    const onBoard = boardV2Enabled() && (pointerPart?.data as { target?: unknown } | undefined)?.target === "tavle2";
    const sentPointer = pointerPart && !onBoard ? pointerSchema.safeParse(pointerPart.data).data : undefined;
    if (pointerPart && !onBoard && !sentPointer) return jsonError(400, "Ugyldig peking.");
    if (onBoard) {
      const resolved = await resolveBoardPointing(user.id, conversationId, pointerPart!.data);
      if (!resolved) return jsonError(400, "Fant ikke det du pekte på. Pek på nytt.");
      boardPointing = { kind: "peking", phrase: resolved.phrase, paths: resolved.paths, block: resolved.block };
    }
    if (sentPointer) {
      pointer = (await resolvePointer(user.id, conversationId, sentPointer)) ?? undefined;
      if (!pointer) return jsonError(400, "Fant ikke det du pekte på. Pek på nytt.");
    }
    // Without the board v2 a gap's part is ignored, like any part the route doesn't know.
    const gapPart = boardV2Enabled() ? message.parts.find((p) => p.type === "data-luke") : undefined;
    if (gapPart) {
      const sent = gapAnswerSchema.safeParse(gapPart.data).data;
      if (!sent || imagePart || pointerPart) return jsonError(400, "Ugyldig svar i luka.");
      gapSent = sent;
      gapAsked = true;
      // What the tutor reads is set once code has checked it; until then the message isn't empty.
      userText = "Svaret mitt i luka.";
    }
    const readingPart = boardV2Enabled() ? message.parts.find((p) => p.type === "data-avlesning") : undefined;
    if (readingPart) {
      const sent = readingSchema.safeParse(readingPart.data).data;
      if (!sent || imagePart || pointerPart || gapPart) return jsonError(400, "Ugyldig avlesning.");
      // Characters that can't be stored (NUL, half a character) are taken out before anything is checked or spent.
      readingSent = { ...sent, lines: cleanReadingLines(sent.lines) };
      userText = "Avlesningen stemmer.";
    }
    const practicePart = boardV2Enabled() ? message.parts.find((p) => p.type === "data-oving") : undefined;
    if (practicePart) {
      const sent = practiceSchema.safeParse(practicePart.data).data;
      if (!sent || imagePart || pointerPart || gapPart || readingPart) return jsonError(400, "Ugyldig valg.");
      practiceSent = sent;
      userText = PRACTICE_LABELS[sent.choice];
    }
  }

  const lengthError = validateMessageLength(userText, MAX_MESSAGE_LENGTH);
  if (lengthError) return jsonError(400, lengthError);

  // Images are referenced by id and must belong to the user. Only the metadata is read here; the bytes (up to 10 MiB)
  // are loaded once the answer is reserved.
  const imageMeta = imageId ? await getImageMeta(user.id, imageId) : null;
  if (imageId && !imageMeta) return jsonError(404, "Fant ikke bildet.");
  if (!userText && !imageMeta) return jsonError(400, "Meldingen er tom.");

  let models = createUserModels(user.id);
  let model;
  try {
    model = await resolveChatModel(user.id, models);
  } catch (error) {
    // The student's connection exists but can't be read (a key problem on the server): not "not connected", so the
    // demo tutor must not take over either.
    if (!(error instanceof CredentialsUnreadableError)) throw error;
    console.error(`[chat] credentials unreadable: ${describeError(error)}`);
    return Response.json(
      { error: "Tilkoblingen din kan ikke leses akkurat nå. Prøv igjen senere, eller koble til på nytt under Innstillinger." },
      { status: 503, headers: { "Retry-After": "60" } }
    );
  }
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
  if (imageMeta && !model.input.includes("image")) {
    return jsonError(
      400,
      `${model.name} kan ikke lese bilder. Velg en annen modell under Innstillinger.`
    );
  }

  // The board v2 searches off the critical path (src/lib/rag/turn-retrieval.ts): a question is searched once the answer
  // is admitted (reserved, and within the demo's quota), while the message is saved, within a budget for the
  // embedding. An answer that follows up on the previous one (in a gap, approving a reading, pointing at the board)
  // builds on that answer's units instead; a photo is read first and searches nothing.
  const retrievalPlan: RetrievalPlan =
    imageMeta || !boardV2Enabled()
      ? { kind: "skip" }
      : followsUp || gapSent || readingSent || boardPointing || practiceSent
        ? { kind: "reuse", unitIds: [] }
        : userText
          ? { kind: "search", text: userText }
          : { kind: "skip" };
  // Stopped when the reservation is released (a later way out, or the answer's end) and when the answer is stopped.
  const retrievalAbort = new AbortController();
  let earlySearch: Promise<TurnRetrieval> | undefined;

  // Reserve the answer before anything is saved or paid for: one conditional UPDATE decides who answers this
  // conversation, and the limits on how many answers run at once. From here the reservation is released on every
  // way out: when the turn ends below, or at once if the request is turned away or fails before it starts.
  const requestId = randomUUID();
  const reservation = await reserveAnswer(user.id, conversationId, requestId);
  if (!reservation.ok) return turnedAway(reservation.reason, user.id);
  // The answer's deadline counts from here, the same moment the reservation does.
  const reservedAt = performance.now();
  const retrievalOptions = { scope: user.id, signal: retrievalAbort.signal, deadline: reservedAt + answerTimeoutMs() };
  const release = () => {
    retrievalAbort.abort();
    return releaseAnswer(user.id, conversationId, requestId).catch((error) =>
      console.error(`[chat] release failed: ${describeError(error)}`)
    );
  };

  let image: StoredImage | null = null;
  // One hard CAS budget for the answer (board v2): the code step (a gap's answer, the approval of a reading) and the
  // tutor's turn take from it, and the code step's CAS stops at the answer's deadline.
  const answerBudget = casBudget();
  try {
    if ("retry" in parsed.data) {
      // Another request may have saved an answer between reading the message and reserving. Checked before the demo
      // allowance is spent, so an old retry doesn't cost one.
      const [now] = await recentMessages(user.id, conversationId, 1);
      if (now?.id !== last?.id) {
        await release();
        return jsonError(409, "Meldingen er allerede besvart.");
      }
    }

    if (await isRepeat()) {
      await release();
      return alreadySent();
    }

    if (imageMeta) {
      image = await getImage(user.id, imageMeta.id);
      if (!image) {
        await release();
        return jsonError(404, "Fant ikke bildet.");
      }
    }

    // An answer in a gap is checked cheaply (no CAS) while this answer holds the reservation, and before any of the
    // demo's answers is spent, so a gap that isn't open costs nothing.
    const gapBoard = gapSent ? await loadBoard(user.id, conversationId) : null;
    // The board the page showed is in the stored history: the step that made its version is still the one stored
    // there (a lost answer's steps are dropped, and the version used again by another step). Without steps, the board
    // stored itself.
    const inHistory =
      gapSent && gapBoard
        ? gapSent.step
          ? gapSent.version <= gapBoard.board.version && (await stepIdAt(user.id, conversationId, gapSent.version)) === gapSent.step
          : gapBoard.board.version === gapSent.version
        : false;
    // The page may wait at «Neste» with the tutor's next steps already stored: the answer still means what it did as
    // long as the gap is open as the page showed it (gapAsShown). On the board stored, the gap's own checks decide.
    const shownBoard =
      inHistory &&
      (gapBoard!.board.version === gapSent!.version ||
        (gapSent!.source !== undefined && gapAsShown(gapBoard!.board, gapSent!.gap, gapSent!.key, gapSent!.source, gapSent!.lhs ?? null)));
    if (gapSent && gapBoard && !shownBoard) {
      // The board has moved on since the student's page showed it (the gap's line changed, or it closed), a lost
      // answer rolled back to a version used again, or the page didn't know which step made it: the same answer could
      // mean something else now. It isn't graded; the tutor reads it as the message the student wrote.
      userText = sanitizeText(gapSent.text).trim() || gapSent.answer;
      gapSent = undefined;
    }
    if (gapSent && gapBoard) {
      const problem = gapProblem(gapBoard.board, gapBoard.secrets, gapSent.gap, gapSent.answer, gapSent.key);
      if (problem) {
        await release();
        return jsonError(gapStatus(problem), problem.message);
      }
    }

    // The approval of a photo's reading is checked against the board under the reservation, by the reading's id,
    // before any of the demo's answers is spent (no CAS yet), so a stale or repeated approval costs nothing.
    const readingBoard = readingSent ? await loadBoard(user.id, conversationId) : null;
    if (readingSent && readingBoard) {
      const problem = confirmProblem(readingBoard.board, readingSent.field, readingSent.reading, readingSent.lines);
      if (problem) {
        await release();
        return jsonError(problem.status, problem.message);
      }
    }

    // «Prøv en lignende» takes the offer on the latest answer, by its id, on the board it was made for, with the task
    // code kept for it: checked under the reservation, before any of the demo's answers is spent. Nothing after this
    // can fail but the database, so the demo's answer is taken only for a press that gets its task and the tutor.
    const practiceTaken = practiceSent ? await takenOffer(user.id, conversationId, practiceSent) : null;
    if (practiceSent && !practiceTaken) {
      await release();
      return jsonError(409, "Denne øvingen gjelder ikke lenger. Spør gjerne om en ny oppgave.");
    }

    if (demo) {
      const allowance = await takeDemoAnswer(user.id, guest ? { guestDailyLimit: guestAnswerLimit() } : undefined);
      if (!allowance.allowed) {
        await release();
        const used: DemoLimitInfo = {
          scope: allowance.scope ?? "student",
          limit: guest ? guestAnswerLimit() : DEMO_DAILY_LIMIT,
          guest,
        };
        return rateLimited(allowance.retryAfterSeconds, demoUsedUp(guest, allowance.scope), { code: DEMO_USED_UP, demo: used });
      }
    }

    // Admitted: the question's search runs while the message is saved and the answer starts.
    if (retrievalPlan.kind === "search") earlySearch = retrieveForTurn(retrievalPlan, retrievalOptions);

    if (gapSent && gapBoard) {
      // A code step before the model (under 0.1 s plus the CAS): a right answer goes into its line with the ✓ and
      // closes the gap; another stands beside the gap, which stays open. The CAS takes from this answer's budget and
      // stops at its deadline; the step is written with the student's message, on top of exactly this version, in
      // one transaction (insertMessage).
      const result = await answerGap(gapBoard.board, gapBoard.secrets, gapSent.gap, gapSent.answer, gapSent.key, codeStepCas(answerBudget, reservedAt + answerTimeoutMs()));
      if (!result.ok) {
        await release();
        return jsonError(gapStatus(result), result.message);
      }
      let written: Pick<MessageBoardStep, "state" | "secrets" | "step"> = result;
      // The task's answer, right, at a «Neste» stop with the tutor's next sub-goals stored behind it: they led to the
      // answer the student has just given, so they go. The board becomes the board at the stop with the answer in
      // it, in this one step (over-queued.ts); the page drops what it had queued.
      let dropped: { from: number; to: number } | undefined;
      if (result.verdict === "ok" && gapBoard.secrets.gaps[gapSent.gap]?.final && gapSent.step && gapSent.version < gapBoard.board.version) {
        const atStop = await boardAtStop(user.id, conversationId, gapSent.step);
        const again = atStop
          ? await answerGap(atStop.board, atStop.secrets, gapSent.gap, gapSent.answer, gapSent.key, codeStepCas(answerBudget, reservedAt + answerTimeoutMs()))
          : null;
        const over = again?.ok && again.verdict === "ok" ? answerOverQueued(gapBoard.board, again) : null;
        if (atStop && over) {
          written = over;
          dropped = atStop.queued;
        }
      }
      stepWrite = { fromVersion: gapBoard.board.version, state: written.state, secrets: written.secrets, step: written.step };
      gapsBefore = gapBoard.secrets;
      codeStep = written.step;
      // The task's answer gap answered right, none left open: the task is done, and code offers one like it after the
      // tutor's sentence.
      const closed = result.verdict === "ok" && taskClosed(written.secrets, gapSent.gap);
      if (closed) closedGap = gapSent.gap;
      rightOnTheWay = result.verdict === "ok" && !gapBoard.secrets.gaps[gapSent.gap]?.final;
      // What the student wrote (a fragment, a side or an equation) is what their message shows and the tutor reads.
      gapUi = {
        kind: "luke",
        gap: gapSent.gap,
        answer: result.typed,
        latex: casToLatex(result.typed) ?? "",
        verdict: result.verdict,
        ...(closed ? { closed: true } : {}),
        ...(result.part ? { part: true } : {}),
        ...(dropped ? { dropped } : {}),
      };
      userText = `Svaret mitt i luka: ${result.typed}`;
    }

    if (readingSent && readingBoard) {
      // The same kind of code step as a gap's: the lines as the student approved them, checked with the CAS within
      // this answer's budget (which the tutor's turn then takes from), and the data the tutor reads about them.
      // Written with the student's message, on top of exactly this version.
      const result = await confirmReading(
        readingBoard.board,
        readingBoard.secrets,
        readingSent.field,
        readingSent.reading,
        readingSent.lines,
        codeStepCas(answerBudget, reservedAt + answerTimeoutMs()),
        kgMisconceptions
      );
      if (!result.ok) {
        await release();
        return jsonError(result.status, result.message);
      }
      stepWrite = { fromVersion: readingBoard.board.version, state: result.state, secrets: result.secrets, step: result.step };
      gapsBefore = readingBoard.secrets;
      codeStep = result.step;
      readingUi = { kind: "avlesning", field: readingSent.field, corrected: result.corrected, block: result.block };
      userText = result.corrected ? "Jeg har rettet avlesningen. Nå stemmer den." : "Avlesningen stemmer.";
    }

    if (practiceSent && practiceTaken) {
      // The task code made and checked when it offered it, committed as it is (no draw, no CAS): written with the
      // student's message, on top of exactly the version it was made for (checked above, and again by insertMessage).
      const { stored, task } = practiceTaken;
      console.info(`[tavla] ${JSON.stringify({ practice: task.ui.template, level: task.ui.level })}`);
      stepWrite = { fromVersion: stored.board.version, state: task.state, secrets: task.secrets, step: task.step };
      gapsBefore = stored.secrets;
      codeStep = task.step;
      practiceUi = task.ui;
    }

    // The student's own lines in the text («… og fikk f'(x) = 2x·eˣ»): code puts them on the board before the tutor
    // answers, checked with the CAS within this answer's budget, and writes them with the student's message, so the
    // first thing on the board comes before the model has written a word (message-work.ts). The tutor is told.
    if (boardV2Enabled() && !("retry" in parsed.data) && !stepWrite && !image && !boardPointing && !followsUp && workInMessage(userText)) {
      const workBoard = await loadBoard(user.id, conversationId);
      const work = await messageWorkStep(workBoard.board, workBoard.secrets, userText, codeStepCas(answerBudget, reservedAt + answerTimeoutMs()));
      if (work) {
        stepWrite = { fromVersion: workBoard.board.version, state: work.state, secrets: work.secrets, step: work.step };
        gapsBefore = workBoard.secrets;
        codeStep = work.step;
        workNote = work.note;
      }
    }

    if (!("retry" in parsed.data)) {
      const saved = await insertMessage(user.id, {
        conversationId,
        role: "user",
        content: userText || IMAGE_ONLY_PROMPT,
        imageId: image?.id ?? null,
        ui: [
          ...(pointer ? [pointer] : []),
          ...(gapUi ? [gapUi] : []),
          ...(boardPointing ? [boardPointing] : []),
          ...(readingUi ? [readingUi] : []),
          ...(practiceUi ? [practiceUi] : []),
        ],
        reservedBy: requestId,
        ...(stepWrite ? { boardStep: stepWrite } : {}),
      }).catch((error: unknown) => {
        if (error instanceof BoardMovedError) return "moved" as const;
        throw error;
      });
      if (saved === "moved") {
        await release();
        return jsonError(409, "Tavla er endret siden du svarte. Se på tavla og svar på nytt.");
      }
      if (!saved) {
        await release();
        return jsonError(404, "Fant ikke samtalen.");
      }
      await setTitleIfDefault(user.id, conversationId, userText || "Bildeanalyse");
    }
  } catch (error) {
    await release();
    throw error;
  }

  const providerName = getProviderOption(model.provider)?.name ?? model.provider;
  const modelLabel = `${model.provider}/${model.id}`;
  const chatModel = model;
  const chatModels = models;

  // The answer belongs to the conversation, not to this request: it is written to the end and saved even if the
  // student reloads or closes the laptop (request.signal is deliberately not used). Only an explicit stop
  // (POST /api/chat/stop) or the deadline for the whole answer aborts it; see src/lib/ai/turns.ts. `after` keeps the
  // work alive past the response.
  const deadline = reservedAt + answerTimeoutMs();
  const turnControl = startTurn(conversationId, { timeoutMs: Math.max(1, deadline - performance.now()) });
  turnControl.signal.addEventListener("abort", () => retrievalAbort.abort(), { once: true });
  // Registered first, so a stop from now on reaches the turn. A stop that came earlier is in the reservation, and so
  // is a takeover after it ran out: the reservation must still be ours, or nothing starts.
  let mayStart = false;
  try {
    mayStart = await startAnswer(user.id, conversationId, requestId);
  } catch (error) {
    turnControl.end();
    await release();
    throw error;
  }
  if (!mayStart) {
    turnControl.end();
    await release();
    // The question is saved and unanswered ("Send på nytt"); the stream just ends.
    return createUIMessageStreamResponse({ stream: createUIMessageStream<ChatUIMessage>({ execute() {} }) });
  }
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
      // The steps the student reads while waiting.
      const progress = createWaitTracker((data) => send({ type: "data-status", data, transient: true }));

      const textId = randomUUID();
      let answer = "";
      let started = false;
      let failure: string | undefined;
      let casCalls = 0;
      let usage: { input: number; cacheRead: number } | undefined;
      // The reading of a photo stands on the board, waiting for the student: the step is tied to this message.
      let readingShown = false;
      /** The tutor's extension stored and sent a step in this answer: the answer is saved with it, said or not. */
      let boardDrawn = false;
      const sources: MessageSource[] = [];
      // What the tools put into this answer, kept with it.
      const ui: MessageUi[] = [];
      // «Prøv en lignende» after a finished task, with the tasks code made for it: saved with the answer (insertMessage)
      // and shown once it is kept.
      let practiceMade: PracticeOfferMade | null = null;
      // The board v2 (TAVLE_V2=1): the extension that owns the board for this answer. Null leaves the turn as before.
      let board: ReturnType<typeof openBoardSession> | null = null;
      // With the board, one hard CAS budget for the answer: the board's checks and the CAS tool take from it.
      let budget: CasBudget | null = null;
      // Where each of the board's sentences starts in the answer, and the step it goes with: kept with the message.
      const sentences: Sentence[] = [];

      const emit = (raw: string) => {
        // NUL can't be stored; a half character split across deltas is mended when the answer is saved.
        const delta = raw.replace(/\u0000/g, "");
        if (!delta) return;
        if (!started) {
          clock.mark("firstText");
          send({ type: "text-start", id: textId });
          started = true;
        }
        answer += delta;
        send({ type: "text-delta", id: textId, delta });
      };

      try {
        send({ type: "data-model", data: modelLabel });
        // How code graded an answer in a gap (null: not graded, a message to the tutor), before its step: the page
        // marks the student's message, and drops or plays what waited behind a «Neste» stop.
        if (gapAsked) send({ type: "data-vurdert", data: gapUi ?? null, transient: true });
        // The code step for an answer in a gap comes first, before anything the model writes.
        if (codeStep) send({ type: "data-tavle", id: `tavle-${codeStep.version}`, data: codeStep });
        if (codeStep) clock.mark("firstStep");
        // What the student pointed at lights up at once, as the server found it.
        if (boardPointing) send({ type: "data-tavlepek", data: boardPointing.paths, transient: true });
        // The board v2 reads a photo of the student's work first (the photo's one answer, with the student's model, or
        // the demo tutor's), and the student approves the reading before anyone explains anything. It fails closed:
        // the photo never goes to the tutor here; a reading that can't be used is told to the student.
        const readsSheet = boardV2Enabled() && image !== null;
        progress.start({ text: Boolean(userText) && !readsSheet, photo: Boolean(image) });
        if (readsSheet) {
          const reading = await readPhoto({
            models: chatModels,
            model: chatModel,
            image: { data: image!.data, mimeType: image!.mime_type },
            signal: turnControl.signal,
          });
          console.info(`[tavla] ${JSON.stringify({ photoRead: reading.ok ? reading.lines.length : reading.reason, ms: reading.ms })}`);
          // The provider failed: the student is told why, as for any answer (below).
          if (!reading.ok && reading.reason === "model") throw new Error(reading.failure ?? "the reading failed");
          const stored = await loadBoard(user.id, conversationId);
          const reply = photoReply(reading.ok ? reading.lines : null, stored.board);
          const saved =
            reply.ok &&
            (await saveBoardStep(user.id, conversationId, {
              fromVersion: stored.board.version,
              state: reply.shown.state,
              secrets: reply.shown.secrets,
              answerId: requestId,
              step: reply.shown.step,
            }));
          if (reply.ok && saved) {
            const step = reply.shown.step;
            sentences.push({ at: answer.length, version: step.version });
            send({ type: "data-setninger", id: "setninger", data: [...sentences] });
            send({ type: "data-tavle", id: `tavle-${step.version}`, data: step });
            progress.writes();
            emit(step.si);
            // The tutor waits for the student: the message is saved with the step (below), and nothing more is said.
            readingShown = true;
          } else {
            progress.writes();
            emit(reply.ok ? PHOTO_UNREAD : reply.message);
          }
          return;
        }
        let retrieved: Retrieved;
        let tutorName: Awaited<ReturnType<typeof getTutorName>>;
        let recent: Awaited<ReturnType<typeof recentMessages>>;
        let storedBoard: Awaited<ReturnType<typeof loadBoard>> | null = null;
        if (boardV2Enabled()) {
          // Everything the model call needs, at once: the search (already running for a question), the history, the
          // board and the tutor's name.
          const recentRead = recentMessages(user.id, conversationId, 10);
          const search: Promise<TurnRetrieval> =
            earlySearch ??
            (retrievalPlan.kind === "reuse"
              ? recentRead.then((r) => retrieveForTurn({ kind: "reuse", unitIds: previousUnitIds(r) }, retrievalOptions))
              : retrieveForTurn(retrievalPlan, retrievalOptions));
          const [found, name, history, stored] = await Promise.all([search, getTutorName(user.id), recentRead, loadBoard(user.id, conversationId)]);
          ({ retrieved } = found);
          clock.mark("retrievalStart", found.startedAt);
          clock.mark("retrievalEnd", found.endedAt);
          clock.retrieval(found.parts);
          tutorName = name;
          recent = history;
          storedBoard = stored;
        } else {
          clock.mark("retrievalStart");
          [retrieved, tutorName] = await Promise.all([
            userText ? retrieveSafely(userText, turnControl.signal, deadline) : NOTHING_FOUND,
            getTutorName(user.id),
          ]);
          clock.mark("retrievalEnd");
          recent = await recentMessages(user.id, conversationId, 10);
        }
        sources.push(
          ...retrieved.units.map((u) => ({ id: u.id, title: unitTitle(u), kind: ROLE_LABELS[u.role], url: u.sourceUrl }))
        );
        progress.retrieved(sources[0]);

        // Markers become what the student saw, and what the student pointed at is part of the question.
        const history = recent.map((m) => ({ role: m.role, content: historyContent(m) }));
        const figures = new Map(
          recent.flatMap((m) => m.ui).filter((u): u is Figure => u.kind === "figure").map((f) => [f.id, f])
        );
        const { system, messages } = assembleContext(retrieved, history, {
          mode: image ? "image" : "text",
          tutorName,
          // The board v2 brings its own rules for how maths is shown (the extension adds its section).
          ...(boardV2Enabled() ? { board: true } : {}),
        });
        if (sources.length > 0) send({ type: "data-sources", data: sources });

        const turn: TurnContext = {
          subject: "r1",
          conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
          answerText: () => answer,
          figures,
          videos: new Map(retrieved.videos.map((v) => [v.url, v])),
          drawn: 0,
          graphCasCalls: 0,
          signal: turnControl.signal,
          deadline,
          place(item) {
            ui.push(item);
            if (item.kind === "figure") send({ type: "data-figure", id: item.id, data: item });
            else if (item.kind === "video") send({ type: "data-video", id: item.id, data: item });
            else send({ type: "data-board", id: item.id, data: item });
            emit(`\n\n${marker(item)}\n\n`);
          },
          highlight(h) {
            send({ type: "data-pek", data: h, transient: true });
          },
        };

        if (storedBoard) {
          budget = answerBudget;
          const closings = closedGap ? earlierClosings(recent) : [];
          board = openBoardSession({
            userId: user.id,
            conversationId,
            board: storedBoard,
            emit: (event) => {
              boardDrawn = true;
              clock.mark("firstStep");
              if (event.complete) clock.mark("firstFullStep");
              send({ type: "data-tavle", id: `tavle-${event.step.version}`, data: event.step });
            },
            deps: {
              cas: budgetedCas(giacCas({ signal: turnControl.signal }), budget),
              budget,
              store: postgresBoardStore(user.id, conversationId),
              answerId: requestId,
              startedAt: clock.t0,
              // A code step went first: the board has content, so the answer's first sentence needn't wait for a step.
              ...(codeStep ? { shownVersion: codeStep.version } : {}),
              ...(workNote || closings.length ? { notes: [workNote, closingsNote(closings)].filter((n): n is string => Boolean(n)) } : {}),
              // A task finished: the sentences earlier tasks were closed with are not said again (smoke 4, E1).
              ...(closings.length ? { saidBefore: closings } : {}),
              ...(gapsBefore ? { gapsBefore: [...openGapKeys(gapsBefore)] } : {}),
              // «Riktig!» about the gap answered right with this message is backed by code's check of the answer.
              ...(gapUi?.verdict === "ok" ? { rightGap: gapUi.gap, onTheWay: rightOnTheWay } : {}),
              mark: (version) => {
                sentences.push({ at: answer.length, version });
                send({ type: "data-setninger", id: "setninger", data: [...sentences] });
              },
            },
          });
        }

        const tools = tutorTools(TUTOR_TOOLS, Boolean(board));
        const runTool = async (call: ToolCall, casCallsSoFar: number) => {
          progress.toolStart(call.name);
          let ok = false;
          try {
            // Over the answer's budget, the CAS tool answers as it does past its own limit.
            const overBudget = budget !== null && call.name === CAS_TOOL_NAME && !budget.take(1);
            const result = await runTutorTool(call, turn, overBudget ? MAX_CAS_CALLS : casCallsSoFar);
            ok = !result.isError;
            return result;
          } finally {
            progress.toolEnd(call.name, ok);
          }
        };
        const result = await runTutorTurn({
          tools,
          extensions: board ? [board.session] : undefined,
          // The board's first step must come within seconds: low reasoning, as measured in the protocol spike.
          ...(board ? { reasoning: "low" as const } : {}),
          // With the board, only the tools offered run (the old board tools are not among them).
          runTool: board ? onlyActiveTools(tools, runTool) : runTool,
          models: chatModels,
          model: chatModel,
          systemPrompt: system,
          messages: toPiMessages(
            messages,
            chatModel,
            image ? { data: image.data, mimeType: image.mime_type } : undefined
          ),
          signal: turnControl.signal,
          clock,
          // With the board, one key per student and provider (an HMAC) for the provider's prompt cache and connection:
          // the fixed prefix (base prompt and the board's instructions) and the conversation so far are read from it.
          ...(board ? { sessionId: tutorSessionKey(user.id, chatModel) } : {}),
          onText: (delta) => {
            if (delta.trim()) progress.writes();
            emit(delta);
          },
          onCasCalls: (count) => send({ type: "data-cas", id: "cas", data: count + (turn.boardChecks ?? 0) }),
        });
        failure = result.failure;
        usage = result.usage;
        if (board) {
          await board.extension.settled();
          // After the tutor's sentence on a finished task: «Prøv en lignende», for the board as the answer left it. A
          // new open gap in the answer means the task isn't finished, and nothing is offered. Code makes and checks
          // each choice's task now, from what is left of this answer's CAS budget; a stop ends the making. The offer and
          // its tasks are saved with the answer, in one transaction that checks the stop and the board's version.
          const live = board.state;
          const stopped = turnControl.signal;
          if (closedGap && !failure && !stopped.aborted && taskClosed(live.secrets, closedGap)) {
            practiceMade = await practiceHistory(user.id, conversationId)
              .then((history) => practiceOffer(live, history, offerCas(answerBudget, stopped), { signal: stopped, gap: closedGap }))
              .catch((error: unknown) => {
                console.error(`[chat] practice offer failed: ${describeError(error)}`);
                return null;
              });
            if (practiceMade && !stopped.aborted) ui.push(practiceMade.offer);
            else practiceMade = null;
          }
          // Times, counts and fixed codes only: the reasons can quote the student's maths.
          const { firstTextMs, firstStepMs, firstStepLineMs, steps, refused, corrections, prompts } = board.extension.stats();
          console.info(`[tavla] ${JSON.stringify({ firstTextMs, firstStepLineMs, firstStepMs, steps, refused, corrections, casCalls: budget?.used(), prompts })}`);
          clock.record("firstStepLine", firstStepLineMs);
        }
        // The board's checks of the lines it marks are CAS calls the student is told about too.
        casCalls = result.casCalls + (turn.boardChecks ?? 0);
        if (!failure && !turnControl.signal.aborted) {
          // What the student reads next to the answer when it was cut short, or instead of an empty one.
          const hasText = answer.replace(/\[\[[^\]]*\]\]/g, "").trim().length > 0;
          if (result.truncated && hasText) emit("\n\n*(Svaret ble avkortet fordi det ble for langt.)*");
          else if (result.costLimited && hasText) {
            emit("\n\n*(Svaret ble stoppet fordi dagens demogrense for kostnad ble nådd.)*");
          } else if (!hasText && gapUi && !result.costLimited && !result.truncated) {
            // A graded gap answer never ends in an empty turn: code says what it found itself.
            emit(gapUi.verdict === "ok" ? "Det stemmer." : "Ikke helt ennå.");
          } else if (!hasText) {
            emit(
              result.costLimited
                ? `Jeg rakk ikke å svare, fordi dagens demogrense for kostnad ble nådd. Prøv igjen senere, eller ${demoWayOn(guest)}.`
                : result.truncated
                  ? "Svaret ble for langt og ble avkortet før jeg fikk skrevet noe. Prøv å spørre om en liten del av gangen."
                  : "Jeg kom ikke frem til et svar denne gangen. Prøv å spørre på nytt, gjerne med litt andre ord."
            );
          }
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      } finally {
        try {
          // Lines still being checked finish (and their steps are stored) before the answer is saved.
          await board?.extension.settled().catch(() => undefined);
          // Keep a partial answer, but mark it so it isn't mistaken for a complete one. Steps the tutor drew are kept
          // with it even when it said nothing (its only sentence a question left out): without a message they would be
          // dropped from the board on the next load (review 7, F1).
          const partial = answer || boardDrawn;
          const gap = answer ? "\n\n" : "";
          if (partial && turnControl.timedOut()) emit(`${gap}*[Svaret tok for lang tid og ble avbrutt.]*`);
          else if (partial && turnControl.signal.aborted) emit(`${gap}*[Du stoppet svaret her.]*`);
          else if (partial && failure) emit(`${gap}*[Svaret ble avbrutt.]*`);
          if (started) {
            send({ type: "text-end", id: textId });
            if (sentences.length) ui.push({ kind: "setninger", segments: sentences });
            const saved = await insertMessage(user.id, {
              conversationId,
              role: "assistant",
              content: answer,
              sources,
              model: modelLabel,
              casCalls,
              ui,
              reservedBy: requestId,
              // The board's steps (stored under this request id) are tied to the message in the same transaction.
              ...(board || readingShown ? { boardAnswer: true } : {}),
              ...(practiceMade ? { practice: { offer: practiceMade.offer, tasks: practiceMade.variants } } : {}),
            });
            if (!saved) console.error("[chat] the answer was not saved: the conversation is gone or the reservation is no longer ours");
            // The offer is shown once it is kept (not stopped, the board as it was): its first task is there to take.
            const offer = practiceMade?.offer;
            if (saved && offer && (await practiceTask(user.id, conversationId, offer.id, offer.options[0], offer.version))) {
              send({ type: "data-ovelse", id: "ovelse", data: offer });
            }
          }
        } finally {
          // Ends the turn for clients that wait for it (the reservation shows as "answering"), however it ended.
          await touchConversation(user.id, conversationId).catch((error) =>
            console.error(`[chat] touch failed: ${describeError(error)}`)
          );
          await release();
          turnControl.end();
          // Numbers and fixed codes only.
          clock.mark("done");
          console.info(clock.log({ board: Boolean(board), inputTokens: usage?.input, cachedTokens: usage?.cacheRead, failed: Boolean(failure) }));
          turnDone();
        }
      }

      if (turnControl.timedOut()) {
        throw new UserFacingError("Svaret tok for lang tid. Prøv igjen, gjerne med et enklere spørsmål.");
      }
      if (failure && !turnControl.signal.aborted) {
        // Only the kind of failure is logged: the provider's message can quote the student's text or a key.
        console.error(`[chat] model call failed: ${describeModelFailure(chatModel.provider, chatModel.id, failure)}`);
        throw new UserFacingError(
          demo
            ? `Demoen svarer ikke akkurat nå. Prøv igjen om litt, eller ${demoWayOn(guest)}.`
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
