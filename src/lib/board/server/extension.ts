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
 * A step is shown action by action: each action that is whole (while the model writes, one with another after it)
 * is run, stored and sent as a part of the step, with the step's sentence on the first part, so the first thing on
 * the board comes long before the step's line ends. The parts are the same whatever pieces the stream comes in: one
 * action at a time, in the model's order. Every part passes the same checks as a whole step (the sentence and
 * heading are guarded with each part), so a refused action leaves the parts before it on the board and the correction
 * round redoes only the rest: its first new step line with the same sentence continues the step (written from the
 * start again or only the rest), and steps it writes again from the answer's start are skipped. Within a message each
 * step line is a step of its own, also one written again after a «tøm». Roles and everything after them in a step
 * wait for the whole line: they colour what follows and can make a later gap's answer, which a whole step holds back
 * from the legend. A step whose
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
  /** The line of the model's message being read (each whole line counts; a partial belongs to the line after them). */
  let lineNo = 0;
  /**
   * The step on the active line, as far as it is shown; `base`: the actions shown before, when the line writes only
   * the rest of a step the correction round continues.
   */
  let active: { line: number; shown: Shown | null; base: Step["gjør"] } | null = null;
  /** The step a refusal broke off with parts shown: the correction round's first new step line may continue it. */
  let continuation: Shown | null = null;
  /**
   * In a correction round, the next of the answer's shown steps the model may write again from the start (it was
   * told not to): such a step is skipped, in order, until a line differs. Null: every step line is new.
   */
  let replay: number | null = null;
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
    // A step broken off with parts shown: the correction round may continue it.
    continuation = active?.shown && !active.shown.complete ? active.shown : null;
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

  /**
   * The units a step is shown in, as ranges of its actions, in the order the model wrote them: each action alone, up to
   * the first `roller`, which goes with everything after it (roles colour what follows and can be a later gap's
   * answer). A step that calls the student's work right is one unit: its claim is checked with all its actions. While
   * the line is being written (`whole` false), only the units that are surely whole: never the held ones.
   */
  function unitsOf(step: Step, whole: boolean): [number, number][] {
    const n = step.gjør.length;
    if (claimsCorrect(step.si) || (step.overskrift !== undefined && claimsCorrect(step.overskrift))) return whole ? [[0, n]] : [];
    const roles = step.gjør.findIndex((a) => a.type === "roller");
    const hold = roles < 0 ? n : roles;
    const units: [number, number][] = [];
    for (let i = 0; i < hold; i++) units.push([i, i + 1]);
    if (whole && (hold < n || n === 0)) units.push([hold, n]);
    return units;
  }

  /** A step as one comparable key: its heading, sentence, actions and buttons. */
  const stepKey = (step: Step) => JSON.stringify([step.overskrift ?? null, step.si, step.gjør, step.valg ?? null]);
  const sameActions = (a: readonly unknown[], b: readonly unknown[]) => JSON.stringify(a) === JSON.stringify(b);

  /**
   * Whether a step line of a correction round repeats the next step already shown (a partial: could still): it is
   * skipped. The first line that doesn't ends the replay for the round.
   */
  function replayed(step: Step, final: boolean): boolean {
    if (replay === null) return false;
    const old = accepted[replay];
    const repeats = old
      ? final
        ? stepKey(old) === stepKey(step)
        : headKey(old) === headKey(step) && sameActions(old.gjør.slice(0, step.gjør.length), step.gjør)
      : false;
    if (!repeats) replay = null;
    else if (final) replay++;
    return repeats;
  }

  /**
   * The step on the active line as the board takes it, or null while it can't be told. Each step line is its own
   * step, so a step written again later in the answer (after a «tøm») is shown again. The exception is the first new
   * step line of a correction round with the heading and sentence of the step the refusal broke off: it continues that
   * step, whether it writes the step from the start again or only the rest.
   */
  function place(step: Step, final: boolean): Step | null {
    if (active?.line !== lineNo) {
      const c = continuation;
      if (c && headKey(c.step) === headKey(step)) {
        // A partial without actions can't tell yet whether it repeats the start or writes the rest.
        if (!step.gjør.length && !final) return null;
        const k = Math.min(c.step.gjør.length, step.gjør.length);
        const again = sameActions(c.step.gjør.slice(0, k), step.gjør.slice(0, k));
        active = { line: lineNo, shown: c, base: again ? [] : c.step.gjør };
      } else active = { line: lineNo, shown: null, base: [] };
      continuation = null;
    }
    return active.base.length ? { ...step, gjør: [...active.base, ...step.gjør] } : step;
  }

  /**
   * Shows the units of a step that aren't shown yet, one at a time in the model's order: each is run on a copy of the
   * board, stored, then sent. A step still being written (`final` false) is shown as its actions come; the whole line
   * ends it. The first part says the sentence; a later part continues the step on the board. What is shown never
   * depends on the pieces the stream came in: a unit refused leaves the units before it on the board, and the
   * correction round is asked only for the rest.
   */
  async function show(written: Step, final: boolean) {
    if (replayed(written, final)) return;
    const step = place(written, final);
    if (!step) return;
    const prior = active!.shown;
    const from = prior?.step.gjør.length ?? 0;
    // A step continued from the start must keep what is already on the board.
    if (prior && !sameActions(step.gjør.slice(0, from), prior.step.gjør.slice(0, step.gjør.length))) {
      return refuse("format", `Steget «${step.si.slice(0, 80)}»`, `det skriver om handlinger som alt står på tavla (gjør[0..${from - 1}]); skriv bare resten`);
    }
    const units = unitsOf(step, final);
    // What isn't shown yet (a step without actions is one empty unit, shown once).
    const todo = units.filter(([a, b]) => b > from || (a === b && !prior)).map(([a, b]): [number, number] => [Math.max(a, from), b]);
    // Split: more than one unit, or a continuation. A step of one unit is shown whole, as before.
    // (While the line is written, a unit shown always has another after it.)
    const split = !final || units.length > 1 || prior !== null;
    for (const [i, [a, b]] of todo.entries()) {
      const last = final && i === todo.length - 1;
      if (!(await commit(step, a, b, last, split))) return;
    }
    // The buttons came after the last action was shown: they go with a part of their own.
    const s = active!.shown;
    if (final && s && !todo.length) {
      if (step.valg && !s.step.valg) await commit(step, s.step.gjør.length, s.step.gjør.length, true, true);
      else if (!s.complete) {
        s.complete = true;
        stats.firstFullStepMs ??= elapsed();
      }
    }
  }

  /** Shows actions a..b of a step as one part; false when it was refused. */
  async function commit(step: Step, a: number, b: number, final: boolean, split: boolean): Promise<boolean> {
    const prior = active!.shown;
    const first = !prior;
    const valg = final ? step.valg : undefined;
    const what = first ? `Steget «${step.si.slice(0, 80)}»` : `Resten av steget «${step.si.slice(0, 80)}» (fra gjør[${a}]; det før står alt på tavla)`;
    // What the student reads: the CAS is never named to them.
    const named = casMention([...(first ? [step.si] : []), ...(valg ?? [])]);
    if (named) return (refuse("påstand", what, named), false);
    const head = { ...(step.overskrift ? { overskrift: step.overskrift } : {}), si: step.si };
    const piece: Step = { ...head, gjør: step.gjør.slice(a, b), ...(valg ? { valg } : {}) };
    const whole: Step = { ...head, gjør: step.gjør.slice(0, b), ...(valg ? { valg } : {}) };
    const n = prior?.n ?? accepted.length + 1;
    const part = prior ? prior.parts + 1 : split ? 1 : undefined;
    const { board, secrets } = io!.state;
    const outcome = await executeStep(board, secrets, piece, deps.cas, {
      earlier: accepted.filter((_, i) => i !== prior?.index),
      n,
      budget: deps.budget,
      whole,
      offset: a,
      shownTexts,
    });
    if (!outcome.ok) return (refuse(outcome.code, what, outcome.message), false);
    if (io!.signal.aborted) return false;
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
    if (!saved) return (refuse("lagring", what, "steget kunne ikke lagres"), false);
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
      active!.shown = { n, parts: part ?? 1, step: whole, index: accepted.length - 1, complete: final };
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
    if (heldProblem) return (refuse("påstand", "En setning før steget", heldProblem), false);
    return true;
  }

  /** The whole part of a step still being written: its units are shown as they come. */
  async function handlePartial(head: Record<string, unknown>, actions: unknown[], raw: string) {
    // The sentence must be known to go with the first part, and the buttons come with the last.
    if (typeof head.si !== "string" || "valg" in head) return;
    writing = raw;
    const parsed = parseStep({ ...head, gjør: actions });
    if (!parsed.ok) return refuse("format", "Steget", `det følger ikke formatet: ${parsed.message}`);
    await show(parsed.step, false);
  }

  async function handleStep(value: unknown) {
    writing = null;
    const parsed = parseStep(value);
    if (!parsed.ok) return refuse("format", "Steget", `det følger ikke formatet: ${parsed.message}`);
    await show(parsed.step, true);
  }

  async function handle(item: ReadItem) {
    if (refusal || stopped || io!.signal.aborted) return;
    if (item.kind === "partial") return handlePartial(item.head, item.actions, item.raw);
    if (++items > MAX_ANSWER_LINES) return refuse("lengde", "Svaret", `høyst ${MAX_ANSWER_LINES} linjer i et svar`);
    lines.push(item.raw);
    try {
      if (item.kind === "text") return await handleText(item.text);
      if (item.kind === "broken") return refuse("json", "Steget", item.message);
      return await handleStep(item.value);
    } finally {
      lineNo++;
    }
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
      lineNo = 0;
      active = null;
      const corrects = Boolean(r) && !stopped && !host.signal.aborted && stats.corrections < maxCorrections && info.roundsLeft > 0;
      if (!corrects) continuation = null;
      replay = corrects && accepted.length ? 0 : null;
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
