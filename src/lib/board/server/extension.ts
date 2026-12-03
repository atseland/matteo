/**
 * The board as a tutor extension (src/lib/ai/extension.ts): it owns the board's instructions, «[Tavla nå]», the line
 * reader, the executor, the correction round and the board's storage. The model writes proposals; only this code
 * changes the board.
 *
 * The flow for one model message: the reader cuts the stream into lines; each line is handled in order on one queue
 * (a step's CAS checks run while the model writes the next line). A sentence goes to the chat, but never ahead of the
 * board: before the first board content it waits for it. A step is run by the executor on a copy of the board;
 * accepted, the board and the step are stored (in one transaction, while the answer holds its reservation), and only
 * then does its sentence go to the chat and the step (validated BoardView changes) to the client. At the first refused
 * line the model's message is stopped at once, and the extension asks for one correction round with the reason (the
 * core's message, candidates included) and the board as it now stands. A step that can't be stored, a used-up CAS
 * budget or an answer past its length stops the board for the answer instead. Logs carry fixed reason codes and
 * counts only.
 *
 * A step is shown action by action while the model writes it: each action that is whole (and has another after it)
 * is run, stored and sent as a part of the step, with the step's sentence on the first part, so the first thing on
 * the board comes long before the step's line ends. Every part passes the same checks as a whole step (the sentence
 * and heading are guarded with each part), so a refused action leaves the parts before it on the board and the
 * correction round redoes only the rest. Roles and everything after them in a step wait for the whole line: they
 * colour what follows and can make a later gap's answer, which a whole step holds back from the legend. A step whose
 * sentence calls the student's work right is shown whole, and a «Riktig!» waiting for the board is said only once
 * the step it goes with is checked whole. A new gap is checked against everything the answer has shown, also what
 * was erased since.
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
import { executeStep, exposedTexts, leakProblem, type RefusalCode } from "./executor";
import { BOARD_INSTRUCTIONS } from "./instructions";
import { LineReader, type ReadItem } from "./reader";
import type { BoardSecrets, BoardState } from "./state";
import type { BoardStore } from "./store";

export type BoardTurnState = { board: BoardState; secrets: BoardSecrets };

/**
 * What the extension sends the client: each accepted step (or part of a step), once it is stored. `complete`: the
 * model's step is shown whole with it.
 */
export type BoardEvent = { type: "step"; step: BoardStep; complete: boolean };

export type BoardStats = {
  /** Milliseconds from the answer's start to the first sentence and the first accepted step. */
  firstTextMs?: number;
  /** The first board content shown: the first step, or the first part of a step shown in parts. */
  firstStepMs?: number;
  /** When the first step the model wrote was shown whole (its last part, or the step at once). */
  firstFullStepMs?: number;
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
  /**
   * The version of a step code showed with the student's message before this answer (their own lines, a gap's
   * answer): the board has content, so the answer's first sentence needn't wait for a step of its own.
   */
  shownVersion?: number;
  /** Facts code adds to «[Tavla nå]» for this turn («[Koden] …»). */
  notes?: readonly string[];
};

/** Lines and characters of the model's text one answer may have: past them, the board stops reading. */
export const MAX_ANSWER_LINES = 24;
export const MAX_ANSWER_CHARS = 24_000;

/** Refusals a correction round can't mend: the board stops for this answer. */
const FINAL: ReadonlySet<RefusalCode> = new Set(["lagring", "budsjett", "lengde", "intern"]);

type Refusal = { code: RefusalCode; what: string; reason: string };

/** A step shown (whole, or the parts of it shown so far): its number in the answer and its place in `accepted`. */
type Shown = { n: number; parts: number; step: Step; index: number; complete: boolean };

const headKey = (step: Pick<Step, "overskrift" | "si">) => JSON.stringify([step.overskrift ?? null, step.si]);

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
  /** The model's steps as far as they are shown (a step shown in parts grows as its parts come), in order. */
  const accepted: Step[] = [];
  /** Each step shown, by its heading and sentence: its number, its parts so far and its place in `accepted`. */
  const shownSteps = new Map<string, Shown>();
  const seen = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  let said = false;
  /**
   * Sentences waiting for the board. A sentence before the first board content waits for it, so the chat never runs
   * ahead of the board; a sentence that claims something is right (`claim`) waits until the board shows what code
   * found about the student's work.
   */
  let waiting: { text: string; claim: boolean }[] = [];
  let reader: LineReader | null = null;
  let lines: string[] = [];
  /** The line of the step being written, as far as it is read (kept with the model's message if it is refused). */
  let writing: string | null = null;
  let refusal: Refusal | null = null;
  /** The board stopped for this answer (a step not stored, the budget or the length used up): nothing more is read. */
  let stopped = false;
  let items = 0;
  let chars = 0;
  let io: ExtIO<BoardTurnState, BoardEvent> | null = null;

  const elapsed = () => (deps.startedAt === undefined ? undefined : Math.round(performance.now() - deps.startedAt));

  /** The version of the last step shown in this answer (or code's step with the student's message): what a sentence after it goes with. */
  let lastVersion: number | null = deps.shownVersion ?? null;

  /** Every text this answer has shown, on the board (erased or not) and in the chat: no later gap may give it away. */
  const shownTexts: string[] = [];

  const say = (text: string, version: number | null) => {
    shownTexts.push(text);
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
    // A claim waits for no correction; a sentence waiting for the board waits for the correction's steps.
    waiting = waiting.filter((w) => !w.claim);
    if (writing !== null) lines.push(writing);
    writing = null;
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
    if (claimsCorrect(text) && !hasStudentWork(board)) waiting.push({ text, claim: true });
    // Before the board shows anything, a sentence waits for it.
    else if (lastVersion === null) waiting.push({ text, claim: false });
    else say(text, lastVersion);
  }

  /** The step already shown that this one starts as (the same heading, sentence and first actions), if any. */
  function shownAs(step: Step): Shown | null {
    const s = shownSteps.get(headKey(step));
    if (!s) return null;
    // The same start: the step being written now is the one shown (as far as both go).
    const k = Math.min(s.step.gjør.length, step.gjør.length);
    return JSON.stringify(s.step.gjør.slice(0, k)) === JSON.stringify(step.gjør.slice(0, k)) ? s : null;
  }

  /**
   * Shows a step's actions up to `upto` that aren't shown yet: run on a copy of the board, stored, then sent. A step
   * still being written (`final` false) is shown in parts as its actions come; the whole line ends it. Only the first
   * part says the sentence; a later part continues the step on the board. A part refused leaves the parts before it
   * on the board, and the correction round is asked only for the rest.
   */
  async function show(step: Step, upto: number, final: boolean) {
    const prior = shownAs(step);
    const from = prior?.step.gjør.length ?? 0;
    const actions = from < upto ? step.gjør.slice(from, upto) : [];
    const valg = final ? step.valg : undefined;
    // A provider that retries starts the answer over: what is shown already is skipped, not shown twice.
    if (prior && !actions.length && !(valg && !prior.step.valg)) {
      if (final && !prior.complete) {
        prior.complete = true;
        stats.firstFullStepMs ??= elapsed();
      }
      return;
    }
    if (!prior && !actions.length && !final) return;
    const first = !prior;
    const what = first ? `Steget «${step.si.slice(0, 80)}»` : `Resten av steget «${step.si.slice(0, 80)}» (fra gjør[${from}]; det før står alt på tavla)`;
    // What the student reads: the CAS is never named to them.
    const named = casMention([...(first ? [step.si] : []), ...(valg ?? [])]);
    if (named) return refuse("påstand", what, named);
    const head = { ...(step.overskrift ? { overskrift: step.overskrift } : {}), si: step.si };
    const piece: Step = { ...head, gjør: actions, ...(valg ? { valg } : {}) };
    const whole: Step = { ...head, gjør: step.gjør.slice(0, from + actions.length), ...(valg ? { valg } : {}) };
    const n = prior?.n ?? accepted.length + 1;
    const part = prior ? prior.parts + 1 : final ? undefined : 1;
    const { board, secrets } = io!.state;
    const outcome = await executeStep(board, secrets, piece, deps.cas, {
      earlier: accepted.filter((_, i) => i !== prior?.index),
      n,
      budget: deps.budget,
      whole,
      offset: from,
      shownTexts,
    });
    if (!outcome.ok) return refuse(outcome.code, what, outcome.message);
    if (io!.signal.aborted) return;
    // Its own id, which a pointing names: the version alone can come to mean another step.
    const built: BoardStep = { ...outcome.part, id: randomUUID(), ...(part ? { part } : {}) };
    // A later part continues the step: the sentence, the heading and its colours went with the first.
    const sent: BoardStep = first ? built : { ...withoutHeading(built), si: "", colours: [] };
    // Stored first, shown after: the student never sees a step the board can't replay.
    const saved = await deps.store
      .saveStep({ fromVersion: board.version, state: outcome.state, secrets: outcome.secrets, answerId: deps.answerId, step: sent })
      .catch((error: unknown) => {
        console.error(`[tavla] saving a step failed: ${describeError(error)}`);
        return false;
      });
    if (!saved) return refuse("lagring", what, "steget kunne ikke lagres");
    // A claim waits until the step it goes with is checked whole: a later part can still show work that doesn't hold.
    const claims = final ? waiting.filter((w) => w.claim).map((w) => w.text) : [];
    const heldProblem = claims.map((t) => claimProblem([t], outcome.state)).find(Boolean) ?? null;
    io!.state.board = outcome.state;
    io!.state.secrets = outcome.secrets;
    if (prior) {
      prior.step = whole;
      prior.parts = part!;
      prior.complete = final;
      accepted[prior.index] = whole;
    } else {
      accepted.push(whole);
      shownSteps.set(headKey(step), { n, parts: part ?? 1, step: whole, index: accepted.length - 1, complete: final });
      stats.steps++;
    }
    const version = sent.version;
    shownTexts.push(...exposedTexts(sent.ops, outcome.state));
    for (const w of waiting) if (!w.claim || (final && !heldProblem)) say(w.text, version);
    waiting = final ? [] : waiting.filter((w) => w.claim);
    if (first) say(step.si, version);
    lastVersion = version;
    io!.emit({ type: "step", step: sent, complete: final });
    stats.firstStepMs ??= elapsed();
    if (final) stats.firstFullStepMs ??= elapsed();
    if (heldProblem) refuse("påstand", "En setning før steget", heldProblem);
  }

  /** The whole part of a step still being written: its actions are shown as they come, up to the first `roller`. */
  async function handlePartial(head: Record<string, unknown>, actions: unknown[], raw: string) {
    // The sentence must be known to go with the first part, and the buttons come with the last.
    if (typeof head.si !== "string" || "valg" in head) return;
    // A step that says the student's work is right is shown whole: what it claims is checked with all its actions.
    if (claimsCorrect(head.si) || (typeof head.overskrift === "string" && claimsCorrect(head.overskrift))) return;
    writing = raw;
    const parsed = parseStep({ ...head, gjør: actions });
    if (!parsed.ok) return refuse("format", "Steget", `det følger ikke formatet: ${parsed.message}`);
    // Roles colour what comes after them in the step and can be a later gap's answer: from them on, the step is shown
    // whole when its line ends, as a step not shown in parts would be.
    const roles = parsed.step.gjør.findIndex((a) => a.type === "roller");
    await show(parsed.step, roles < 0 ? parsed.step.gjør.length : roles, false);
  }

  async function handleStep(value: unknown) {
    writing = null;
    const parsed = parseStep(value);
    if (!parsed.ok) return refuse("format", "Steget", `det følger ikke formatet: ${parsed.message}`);
    await show(parsed.step, parsed.step.gjør.length, true);
  }

  async function handle(item: ReadItem) {
    if (refusal || stopped || io!.signal.aborted) return;
    if (item.kind === "partial") return handlePartial(item.head, item.actions, item.raw);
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
    const shown = accepted.length ? ` ${accepted.length} steg er alt vist (helt eller delvis, se tavla); gjenta dem ikke.` : "";
    return [
      `[Koden] ${r.what} ble ikke vist: ${r.reason}.${shown}`,
      describeBoard(state.board, state.secrets),
      "Skriv resten av svaret i samme format (én JSON-linje per steg), og rett det som ble avvist.",
    ].join("\n");
  }

  /** The sentences still waiting are said (the answer ends without more steps): the claims only if nothing refused them. */
  const sayWaiting = (claims: boolean) => {
    for (const w of waiting) if (!w.claim || claims) say(w.text, lastVersion);
    waiting = [];
  };

  return {
    name: "tavla",
    ownsText: true,
    systemSection: () => BOARD_INSTRUCTIONS,
    turnContext: (state) => [describeBoard(state.board, state.secrets), ...(deps.notes ?? [])].join("\n"),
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
      const r = refusal;
      const kept = lines.join("\n");
      reader = null;
      lines = [];
      writing = null;
      refusal = null;
      const corrects = Boolean(r) && !stopped && !host.signal.aborted && stats.corrections < maxCorrections && info.roundsLeft > 0;
      // The message ended without more steps: what waited for the board is said (a claim only if nothing refused it).
      if (!corrects) sayWaiting(!r && !stopped);
      if (!r || !corrects) return;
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

/** A step without its heading (a later part of a step shown in parts). */
function withoutHeading(step: BoardStep): BoardStep {
  const rest = { ...step };
  delete rest.overskrift;
  return rest;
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
