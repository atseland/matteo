/**
 * The board as a tutor extension (src/lib/ai/extension.ts): it owns the board's instructions, «[Tavla nå]», the line
 * reader, the executor, the correction round and the board's storage. The model writes proposals; only this code
 * changes the board.
 *
 * The flow for one model message: the reader cuts the stream into lines; each line is handled in order on one queue
 * (a step's CAS checks run while the model writes the next line). A sentence goes to the chat. A step is run by the
 * executor on a copy of the board; accepted, the board and the step are stored (in one transaction, while the answer
 * holds its reservation), and only then does its sentence go to the chat and the step (validated BoardView changes)
 * to the client. At the first refused line the model's message is stopped at once, and the extension asks for one
 * correction round with the reason (the core's message, candidates included) and the board as it now stands. A step
 * that can't be stored, a used-up CAS budget or an answer past its length stops the board for the answer instead.
 * Logs carry fixed reason codes and counts only.
 */
import { randomUUID } from "node:crypto";
import type { ExtensionSession, ExtIO, MessageEndInfo, TutorExtension } from "@/lib/ai/extension";
import { openSession } from "@/lib/ai/extension";
import { describeError } from "@/lib/chat-log";
import type { Cas } from "../cas";
import { parseStep, type Step } from "../lang";
import type { BoardStep } from "../stream";
import type { CasBudget } from "./budget";
import { casMention, claimProblem, claimsCorrect } from "./claims";
import { describeBoard } from "./describe";
import { executeStep, leakProblem, type RefusalCode } from "./executor";
import { BOARD_INSTRUCTIONS } from "./instructions";
import { LineReader, type ReadItem } from "./reader";
import type { BoardSecrets, BoardState } from "./state";
import type { BoardStore } from "./store";

export type BoardTurnState = { board: BoardState; secrets: BoardSecrets };

/** What the extension sends the client: each accepted step, once it is stored. */
export type BoardEvent = { type: "step"; step: BoardStep };

export type BoardStats = {
  /** Milliseconds from the answer's start to the first sentence and the first accepted step. */
  firstTextMs?: number;
  firstStepMs?: number;
  /** When the model had written the first step's line (before code checked and stored it). */
  firstStepLineMs?: number;
  steps: number;
  /** Why lines were refused, as fixed codes (what may be logged). */
  refused: RefusalCode[];
  /** The refusals' messages, for tests and the correction round only: they can quote the student's maths. */
  reasons: string[];
  corrections: number;
};

export type BoardExtensionDeps = {
  /** The CAS, already taking each call from the answer's budget (budgetedCas). */
  cas: Cas;
  /** The answer's CAS budget, shared with the tutor's CAS tool. */
  budget?: CasBudget;
  store: Pick<BoardStore, "saveStep">;
  /** The answer's id (the chat request id, which holds the reservation): steps are stored under it. */
  answerId: string;
  /** When the answer started (performance.now()), for the time to the first step. */
  startedAt?: number;
  /** Correction rounds per answer (default 1). */
  maxCorrections?: number;
  /**
   * Called just before each sentence goes to the chat, with the version of the step it goes with (its own step, or
   * the last step before it; null before the first): the route keeps where each sentence starts with the answer, so
   * the chat shows it as the board shows that step.
   */
  mark?: (version: number | null) => void;
};

/** Lines and characters of the model's text one answer may have: past them, the board stops reading. */
export const MAX_ANSWER_LINES = 24;
export const MAX_ANSWER_CHARS = 24_000;

/** Refusals a correction round can't mend: the board stops for this answer. */
const FINAL: ReadonlySet<RefusalCode> = new Set(["lagring", "budsjett", "lengde", "intern"]);

type Refusal = { code: RefusalCode; what: string; reason: string };

export type BoardExtension = TutorExtension<BoardTurnState, BoardEvent> & {
  /** Resolves when every line read so far is handled (the route awaits it before saving the answer). */
  settled(): Promise<void>;
  stats(): BoardStats;
  /** The steps this answer committed (stored and shown), in order: what the evals count as accepted. */
  shown(): Step[];
};

export function createBoardExtension(deps: BoardExtensionDeps): BoardExtension {
  const maxCorrections = deps.maxCorrections ?? 1;
  const stats: BoardStats = { steps: 0, refused: [], reasons: [], corrections: 0 };
  const accepted: Step[] = [];
  const seen = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  let said = false;
  /** Sentences that claim something is right, held until the board shows what code found about the student's work. */
  let held: string[] = [];
  let reader: LineReader | null = null;
  let lines: string[] = [];
  let refusal: Refusal | null = null;
  /** The board stopped for this answer (a step not stored, the budget or the length used up): nothing more is read. */
  let stopped = false;
  let items = 0;
  let chars = 0;
  let io: ExtIO<BoardTurnState, BoardEvent> | null = null;

  const elapsed = () => (deps.startedAt === undefined ? undefined : Math.round(performance.now() - deps.startedAt));

  /** The version of the last step shown in this answer: what a sentence after it goes with. */
  let lastVersion: number | null = null;

  const say = (text: string, version: number | null) => {
    deps.mark?.(version);
    io!.say(said ? `\n\n${text}` : text);
    said = true;
    stats.firstTextMs ??= elapsed();
  };

  const refuse = (code: RefusalCode, what: string, reason: string) => {
    if (refusal || stopped) return;
    if (FINAL.has(code)) stopped = true;
    refusal = { code, what, reason };
    stats.refused.push(code);
    stats.reasons.push(`${what}: ${reason}`);
    // A fixed code only: the reason can quote the student's maths.
    console.warn(`[tavla] refused: ${code}`);
    held = [];
    reader?.discard();
    io!.abort(code);
  };

  const hasStudentWork = (s: BoardState) => s.fields.some((f) => f.kind === "elevarbeid");

  async function handleText(text: string) {
    const key = `t:${text}`;
    if (seen.has(key)) return;
    const { board, secrets } = io!.state;
    const leak = await leakProblem([text], board, secrets, deps.cas);
    if (leak) return refuse(leak.code, `Setningen «${text.slice(0, 80)}»`, leak.message);
    const claim = claimProblem([text], board) ?? casMention([text]);
    if (claim) return refuse("påstand", `Setningen «${text.slice(0, 80)}»`, claim);
    seen.add(key);
    // «Riktig!» before the board has the student's work: it waits until a step shows what code found.
    if (claimsCorrect(text) && !hasStudentWork(board)) held.push(text);
    else say(text, lastVersion);
  }

  async function handleStep(value: unknown) {
    const parsed = parseStep(value);
    if (!parsed.ok) return refuse("format", "Steget", `det følger ikke formatet: ${parsed.message}`);
    const step = parsed.step;
    // A provider that retries starts the answer over: a step already shown is skipped, not shown twice.
    const key = `s:${JSON.stringify(step)}`;
    if (seen.has(key)) return;
    const what = `Steget «${step.si.slice(0, 80)}»`;
    // What the student reads: the CAS is never named to them.
    const named = casMention([step.si, ...(step.valg ?? [])]);
    if (named) return refuse("påstand", what, named);
    const { board, secrets } = io!.state;
    const outcome = await executeStep(board, secrets, step, deps.cas, { earlier: accepted, n: accepted.length + 1, budget: deps.budget });
    if (!outcome.ok) return refuse(outcome.code, what, outcome.message);
    if (io!.signal.aborted) return;
    // Its own id, which a pointing names: the version alone can come to mean another step.
    const part: BoardStep = { ...outcome.part, id: randomUUID() };
    // Stored first, shown after: the student never sees a step the board can't replay.
    const saved = await deps.store
      .saveStep({ fromVersion: board.version, state: outcome.state, secrets: outcome.secrets, answerId: deps.answerId, step: part })
      .catch((error: unknown) => {
        console.error(`[tavla] saving a step failed: ${describeError(error)}`);
        return false;
      });
    if (!saved) return refuse("lagring", what, "steget kunne ikke lagres");
    const heldProblem = held.map((t) => claimProblem([t], outcome.state)).find(Boolean) ?? null;
    io!.state.board = outcome.state;
    io!.state.secrets = outcome.secrets;
    accepted.push(step);
    seen.add(key);
    const version = outcome.part.version;
    if (!heldProblem) for (const t of held) say(t, version);
    held = [];
    say(step.si, version);
    lastVersion = version;
    io!.emit({ type: "step", step: part });
    stats.steps++;
    stats.firstStepMs ??= elapsed();
    if (heldProblem) refuse("påstand", "En setning før steget", heldProblem);
  }

  async function handle(item: ReadItem) {
    if (refusal || stopped || io!.signal.aborted) return;
    if (++items > MAX_ANSWER_LINES) return refuse("lengde", "Svaret", `høyst ${MAX_ANSWER_LINES} linjer i et svar`);
    lines.push(item.raw);
    if (item.kind === "text") return handleText(item.text);
    if (item.kind === "broken") return refuse("json", "Steget", item.message);
    return handleStep(item.value);
  }

  const enqueue = (item: ReadItem) => {
    if (item.kind === "step") stats.firstStepLineMs ??= elapsed();
    queue = queue.then(() => handle(item)).catch((error: unknown) => {
      console.error(`[tavla] a line failed: ${describeError(error)}`);
      refuse("intern", "Steget", "koden kunne ikke vise det");
    });
  };

  function correction(r: Refusal, state: BoardTurnState): string {
    const shown = accepted.length ? ` ${accepted.length} steg er alt vist; gjenta dem ikke.` : "";
    return [
      `[Koden] ${r.what} ble ikke vist: ${r.reason}.${shown}`,
      describeBoard(state.board, state.secrets),
      "Skriv resten av svaret i samme format (én JSON-linje per steg), og rett det som ble avvist.",
    ].join("\n");
  }

  return {
    name: "tavla",
    ownsText: true,
    systemSection: () => BOARD_INSTRUCTIONS,
    turnContext: (state) => describeBoard(state.board, state.secrets),
    onTextDelta(delta, host) {
      io = host;
      if (refusal || stopped) return;
      chars += delta.length;
      if (chars > MAX_ANSWER_CHARS) {
        queue = queue.then(() => refuse("lengde", "Svaret", `høyst ${MAX_ANSWER_CHARS} tegn i et svar`));
        return;
      }
      reader ??= new LineReader(enqueue);
      reader.feed(delta);
    },
    async onMessageEnd(host, info: MessageEndInfo) {
      io = host;
      if (!refusal && !stopped && !info.abortedByExtension) reader?.end();
      await queue;
      // The message ended without the student's work on the board: what was held, is said.
      if (!refusal && !stopped) for (const t of held) say(t, lastVersion);
      held = [];
      const r = refusal;
      const kept = lines.join("\n");
      reader = null;
      lines = [];
      refusal = null;
      if (!r || stopped || host.signal.aborted) return;
      if (stats.corrections >= maxCorrections || info.roundsLeft <= 0) return;
      stats.corrections++;
      return { followUp: correction(r, host.state), keep: kept };
    },
    settled: async () => {
      // Lines may queue more lines while they run; wait until the queue is still.
      let last: Promise<void>;
      do {
        last = queue;
        await last;
      } while (last !== queue);
    },
    stats: () => ({ ...stats, refused: [...stats.refused], reasons: [...stats.reasons] }),
    shown: () => structuredClone(accepted),
  };
}

/** Opens the board for one answer: the extension bound to the conversation's stored board and the client channel. */
export function openBoardSession(input: {
  userId: string;
  conversationId: string;
  board: BoardTurnState;
  emit: (event: BoardEvent) => void;
  deps: BoardExtensionDeps;
}): { session: ExtensionSession; extension: BoardExtension; state: BoardTurnState } {
  const extension = createBoardExtension(input.deps);
  const state = input.board;
  const session = openSession(extension, { state, emit: input.emit, userId: input.userId, conversationId: input.conversationId });
  return { session, extension, state };
}
