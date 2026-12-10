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
 * is checked against the format, run, stored and sent as a part of the step, with the step's sentence on the first
 * part, so the first thing on the board comes long before the step's line ends. There is one way to do it: a line
 * that comes whole is shown as one written in pieces, so what is shown never depends on how the stream was cut. A
 * heading must come before the actions (once a part is shown, a later one can't go with it). Every part passes the
 * same checks as a whole step; every part sent validates for the client. A refused action ends the step, and what the
 * step had shown is taken away again (a last part of its own that removes it, stored like any other, so a reload shows
 * the same board) before the correction round, which writes only new steps, checked like any other (nothing is matched
 * against what is shown, so a step written again is shown again). After a substitution that gives 0/0 or ∞/∞ the board
 * stops for «Neste»: the next step gets code's heading if it has none. Roles and everything after them in a
 * step wait for the whole line: they colour what follows and can make a later gap's answer, which a whole step holds
 * back from the legend. A step whose sentence calls the student's work right is shown whole, and a «Riktig!» waiting
 * for the board is said only once the step it goes with is checked whole. A new gap (by instance) is checked against
 * everything the answer has shown, also what was erased since, and against the sentences waiting to be said with it.
 */
import { randomUUID } from "node:crypto";
import type { ExtensionSession, ExtIO, MessageEndInfo, TutorExtension } from "@/lib/ai/extension";
import { openSession } from "@/lib/ai/extension";
import { describeError } from "@/lib/chat-log";
import type { Cas } from "../cas";
import { LIMITS, parseStep, type Step } from "../lang";
import { applyOps, boardStepSchema, diffViews, type BoardStep } from "../stream";
import type { CasBudget } from "./budget";
import { casMention, claimProblem, claimsCorrect, unsupportedClaim } from "./claims";
import { describeBoard } from "./describe";
import { executeStep, exposedTexts, leakProblem, newGapIn, type RefusalCode } from "./executor";
import { BOARD_INSTRUCTIONS } from "./instructions";
import { LineReader, type ReadItem } from "./reader";
import { boardView, type BoardSecrets, type BoardState } from "./state";
import { releaseRoles } from "./held";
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
  /**
   * What became of the answer's prompts (its questions, «Skriv svaret.»): `bundet`, said with the step that made the
   * gap they ask for; `fjernet`, left out because the gap the student was already answering is the question.
   */
  prompts?: "bundet" | "fjernet";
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
  /** The gap the student answered right with the message this answer replies to: claims in this turn are backed by that check, not held against older ringed lines. */
  rightGap?: string;
  /** What earlier answers said that this one must not say again (how earlier tasks were closed): such a sentence goes. */
  saidBefore?: readonly string[];
  /**
   * The gaps (by key) open before code's step with the student's message, when there was one: a gap that step opened
   * (a practice task's) is new to this answer, so the answer's prompts about it stay. Without it, the gaps open when
   * the answer begins.
   */
  gapsBefore?: readonly string[];
};

/** Lines and characters of the model's text one answer may have: past them, the board stops reading. */
export const MAX_ANSWER_LINES = 24;
export const MAX_ANSWER_CHARS = 24_000;

/** Refusals a correction round can't mend: the board stops for this answer. */
const FINAL: ReadonlySet<RefusalCode> = new Set(["lagring", "budsjett", "lengde", "intern"]);

/**
 * `cut`: how many of the refused step's actions were shown before it (the step ends there); `revert`: that step, whose
 * parts are taken away again before the correction round.
 */
type Refusal = { code: RefusalCode; what: string; reason: string; cut?: number; from?: number; revert?: Shown };

/**
 * A step shown (whole, or the parts of it shown so far): its number in the answer, its place in `accepted`, the board
 * before its first part and the stop then waiting (what a refusal later in the step goes back to), the heading code
 * gave it (a stop), and where in the model's line it begins (`from`: a stop inside the line begins a new step there).
 */
type Shown = {
  n: number;
  parts: number;
  step: Step;
  index: number;
  complete: boolean;
  before: BoardTurnState;
  stopBefore: string | null;
  heading?: string;
  from: number;
};

/** The members of a step the model wrote before `gjør`, in its order: what is known while the actions come. */
function headOf(value: Record<string, unknown>): Record<string, unknown> {
  const head: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (key === "gjør") break;
    head[key] = v;
  }
  return head;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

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
  /** The step on the active line, as far as it is shown: each step line is a step of its own. */
  let active: { line: number; shown: Shown | null; model: Step | null } | null = null;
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
  /** The step and part this answer showed last: what code adds when the answer ends continues it. */
  let lastPart: { n: number; part: number } | null = null;

  /** Every text this answer has shown, on the board (erased or not) and in the chat: no later gap may give it away. */
  const shownTexts: string[] = [];
  /** The steps begun in this answer (a step taken away keeps its number). */
  let started = 0;
  /** The heading of a «Neste» stop before the next step (after a substitution that gives 0/0 or ∞/∞). */
  let pendingStop: string | null = null;
  /** The sentences of steps taken away: the correction round's step that says the same is not said twice. */
  const takenAway = new Set<string>();

  /**
   * The answer's prompts (isPrompt) written before it made the gap or showed the buttons they ask about: held, and
   * said with the step that makes that gap (in `commit`, right after its sentence), so the chat never asks ahead of
   * the board and every sentence still goes with the newest step. `n`: the step whose sentence it was (null: a line of
   * text); a step taken away takes its prompts with it. A prompt once the answer has made a gap is said at once.
   */
  let prompts: { text: string; n: number | null }[] = [];
  let startGaps: Set<string> | null = null;
  let choices = false;
  /**
   * A step shown in parts has made a gap but isn't whole yet: a later part can still be refused and the step taken
   * away with its gap, so its prompts wait for its last part.
   */
  let gapPending = false;
  /** Whether the answer asks already: a gap it made (or code's step with the message made) is open, or it showed buttons. */
  const asking = () => choices || (!gapPending && [...openGapKeys(io!.state.secrets)].some((k) => !startGaps?.has(k)));

  /**
   * What this answer has said, as words: each text, and each sentence of it. A text that comes again nearly the same
   * (a first try and its correction round) is not said again, nor a sentence of it that was.
   */
  const saidWords: string[][] = [];
  /**
   * The sentences of four words or more earlier tasks were closed with, word for word in order: only the very same
   * sentence is not said again (the same words in another order can say the opposite), and a short one («Riktig!») may.
   */
  const saidBefore = new Set(
    (deps.saidBefore ?? []).flatMap((text) => sentencesOf(text).map(wordsOf).filter((w) => w.length >= 4).map((w) => w.join(" ")))
  );
  /** `from`: the step whose sentence this is, for the prompts held from it. `asks`: say its prompts too (they are due). */
  const say = (written: string, version: number | null, { from = null, asks = false }: { from?: number | null; asks?: boolean } = {}) => {
    const all = asks || asking() ? written : withoutPrompts(written, from);
    const whole = wordsOf(all);
    if (!whole.length || saidWords.some((before) => nearlySame(before, whole))) return;
    const sentences = sentencesOf(all);
    const fresh = sentences.filter((sentence) => {
      const words = wordsOf(sentence);
      return words.length > 0 && !saidWords.some((before) => nearlySame(before, words)) && !saidBefore.has(words.join(" "));
    });
    if (!fresh.length) return;
    saidWords.push(whole, ...(sentences.length > 1 ? fresh.map(wordsOf) : []));
    const text = fresh.join(" ");
    shownTexts.push(text);
    deps.mark?.(version);
    io!.say(said ? `\n\n${text}` : text);
    said = true;
    stats.firstTextMs ??= elapsed();
  };

  /** The text without its prompts, which are held (and guard later gaps as if shown: they will be, or never). */
  const withoutPrompts = (text: string, from: number | null) => {
    const sentences = sentencesOf(text);
    const asks = sentences.filter(isPrompt);
    if (!asks.length) return text;
    // The prompts of one text stay together, as they were written.
    prompts.push({ text: asks.join(" "), n: from });
    shownTexts.push(...asks);
    return sentences.filter((s) => !isPrompt(s)).join(" ");
  };

  /** The prompts held, said with the step that made the gap (or showed the buttons) they ask about. */
  const sayPrompts = (version: number) => {
    const held = prompts;
    prompts = [];
    if (held.length) stats.prompts = "bundet";
    for (const p of held) say(p.text, version, { asks: true });
  };

  /**
   * The prompts still held when the answer ends, which made no gap and showed no buttons: with only the gap the
   * student was already answering open, they go (that gap is the question, and a prompt of the model's may ask for
   * another: «Hva blir hele den deriverte?» while the box asks for u′); with no gap open, they are said last.
   */
  const settlePrompts = () => {
    if (!prompts.length) return;
    if (openGapKeys(io!.state.secrets).size && !asking()) {
      prompts = [];
      stats.prompts = "fjernet";
      return;
    }
    const held = prompts;
    prompts = [];
    for (const p of held) say(p.text, lastVersion, { asks: true });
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
    // A step broken off with parts shown ends there: what is shown stays, and the correction writes new steps.
    const broken = active?.line === lineNo && active.shown && !active.shown.complete ? active.shown : null;
    if (broken) {
      broken.complete = true;
      refusal.cut = broken.from + broken.step.gjør.length;
      refusal.from = broken.from;
      // Nothing of a step that broke off stays stranded: it is taken away before the correction round.
      if (code !== "lagring") refusal.revert = broken;
    }
    if (writing !== null) lines.push(writing);
    writing = null;
    reader?.discard();
    io!.abort(code);
  };

  const hasStudentWork = (s: BoardState) => s.fields.some((f) => f.kind === "elevarbeid");
  /** Whether this model message is the answer's last chance: no correction round is left after it. */
  const lastRound = () => stats.corrections >= maxCorrections;

  async function handleText(text: string): Promise<void> {
    const key = `t:${text}`;
    if (seen.has(key)) return;
    const { board, secrets } = io!.state;
    const leak = await leakProblem([text], board, secrets, deps.cas);
    if (leak) return refuse(leak.code, `Setningen «${text.slice(0, 80)}»`, leak.message);
    // After a gap code graded right the student has just done the work right: claims in this turn are backed by that
    // check, not held against older ringed lines.
    const backed = deps.rightGap !== undefined;
    const claim = (backed ? null : claimProblem([text], board)) ?? casMention([text]);
    if (claim) {
      if (!lastRound()) return refuse("påstand", `Setningen «${text.slice(0, 80)}»`, claim);
      // With no correction round left, only the sentences that claim go: the rest of the answer stands.
      seen.add(key);
      stats.reasons.push(`dropped: ${claim}`);
      const rest = sentencesOf(text)
        .filter((sentence) => !((backed ? null : claimProblem([sentence], board)) ?? casMention([sentence])))
        .join(" ");
      return rest && rest !== text ? handleText(rest) : undefined;
    }
    seen.add(key);
    // «Riktig!» before code has checked the student's work (not on the board, or there but not checked to hold): it
    // waits until a step shows what code found.
    if (!backed && claimsCorrect(text) && (!hasStudentWork(board) || unsupportedClaim([text], board))) waiting.push({ text, claim: true });
    // Before the board shows anything, a sentence waits for it.
    else if (lastVersion === null) waiting.push({ text, claim: false });
    else say(text, lastVersion);
  }

  /**
   * The units a step is shown in, as ranges of its actions, in the order the model wrote them: each action alone, up to
   * the first `roller`, which goes with everything after it (roles colour what follows and can be a later gap's
   * answer). A substitution always ends its unit, so a stop for «Neste» it asks for (0/0) comes before what follows it,
   * held or not. A step that calls the student's work right is one unit: its claim is checked with all its actions.
   * Before the line is whole (`whole` false), only the units that are surely whole: never the held ones.
   */
  function unitsOf(step: Step, whole: boolean): [number, number][] {
    const n = step.gjør.length;
    if (claimsCorrect(step.si) || (step.overskrift !== undefined && claimsCorrect(step.overskrift))) return whole ? [[0, n]] : [];
    const roles = step.gjør.findIndex((a) => a.type === "roller");
    const hold = roles < 0 ? n : roles;
    const units: [number, number][] = [];
    for (let i = 0; i < hold; i++) units.push([i, i + 1]);
    if (!whole || (hold === n && n > 0)) return units;
    // The held actions, cut after each substitution.
    let start = hold;
    for (let i = hold; i < n; i++) {
      if (step.gjør[i].type === "innsetting" && i + 1 < n) {
        units.push([start, i + 1]);
        start = i + 1;
      }
    }
    units.push([start, n]);
    return units;
  }

  /**
   * The one way a step's line is shown, whether it streamed in pieces or came whole: the actions known (`actions`; while
   * the line is written, those with another after them), checked against the format one at a time in the model's
   * order, and the units not shown yet run, stored and sent one by one. An action the format refuses stops the step
   * after the ones before it; `final`: the line is whole (the last unit and the buttons go with it).
   */
  async function advance(head: Record<string, unknown>, actions: readonly unknown[], final: boolean) {
    if (active?.line !== lineNo) active = { line: lineNo, shown: null, model: null };
    const from = active.shown ? active.shown.from + active.shown.step.gjør.length : 0;
    let step: Step | null = active.model;
    let bad: { index: number; message: string } | null = null;
    for (let k = from + 1; k <= actions.length; k++) {
      const parsed = parseStep({ ...head, gjør: actions.slice(0, k) });
      if (!parsed.ok) {
        bad = { index: k - 1, message: parsed.message };
        break;
      }
      step = parsed.step;
    }
    if (!bad && final && actions.length === 0) {
      const parsed = parseStep({ ...head, gjør: [] });
      if (parsed.ok) step = parsed.step;
      else bad = { index: 0, message: parsed.message };
    }
    active.model = step;
    const whole = final && !bad;
    if (step) {
      // An action the format refuses ends the step: what is valid before it is shown, the held units too.
      const units = unitsOf(step, whole || bad !== null);
      // What isn't shown yet (a step without actions is one empty unit, shown once).
      const todo = units.filter(([a, b]) => b > from || (a === b && !active!.shown));
      // A step of one unit, whole, is shown as one step; every other is shown in parts.
      const split = !whole || units.length > 1;
      for (const [i, [a, b]] of todo.entries()) {
        if (!(await commit(step, a, b, whole && i === todo.length - 1, split))) return;
      }
    }
    if (bad) {
      const what = active.shown ? `Steget «${String(head.si).slice(0, 80)}» fra gjør[${bad.index}]` : "Steget";
      return refuse("format", what, `det følger ikke formatet: ${bad.message}`);
    }
  }

  /** Shows actions a..b of a step as one part; false when it was refused. */
  async function commit(model: Step, a: number, b: number, final: boolean, split: boolean): Promise<boolean> {
    let prior = active!.shown;
    // A stop code asked for inside the step (a substitution that gives 0/0) ends the step there: the rest of the line
    // is a new step behind the stop, whose sentence was said already.
    const cut = Boolean(prior && pendingStop);
    if (cut) {
      prior!.complete = true;
      prior = null;
      // The step before the stop is whole: the prompts for a gap it made go with it, not behind the stop.
      if (gapPending && lastVersion !== null) {
        gapPending = false;
        sayPrompts(lastVersion);
      }
    }
    const first = !prior;
    const from = prior ? prior.from : cut ? a : 0;
    const valg = final ? model.valg : undefined;
    // A stop code asked for goes before the next step: the step gets code's heading when it has none.
    const heading = cut ? pendingStop! : (model.overskrift ?? prior?.heading ?? (first && pendingStop ? pendingStop : undefined));
    const step: Step = { ...model, si: cut ? "" : model.si, ...(heading ? { overskrift: heading } : {}) };
    const what = first ? `Steget «${step.si.slice(0, 80)}»` : `Steget «${step.si.slice(0, 80)}» fra gjør[${a}]`;
    // What the student reads: the CAS is never named to them.
    const named = casMention([...(first ? [step.si] : []), ...(valg ?? [])]);
    if (named) return (refuse("påstand", what, named), false);
    const head = { ...(step.overskrift ? { overskrift: step.overskrift } : {}), si: step.si };
    const piece: Step = { ...head, gjør: step.gjør.slice(a, b), ...(valg ? { valg } : {}) };
    const whole: Step = { ...head, gjør: step.gjør.slice(from, b), ...(valg ? { valg } : {}) };
    const n = prior?.n ?? started + 1;
    const part = prior ? prior.parts + 1 : split || cut ? 1 : undefined;
    const { board, secrets } = io!.state;
    const run = () =>
      executeStep(board, secrets, piece, deps.cas, {
        earlier: accepted.filter((_, i) => i !== prior?.index),
        n,
        budget: deps.budget,
        whole,
        offset: a,
        shownTexts,
        ...(deps.rightGap !== undefined ? { rightGap: deps.rightGap } : {}),
      });
    let outcome = await run();
    // With no correction round left, a claim in the step's sentence takes only the sentence: the step is shown without it.
    if (!outcome.ok && outcome.code === "påstand" && lastRound() && step.si) {
      stats.reasons.push(`dropped: ${outcome.message}`);
      step.si = piece.si = whole.si = "";
      outcome = await run();
    }
    // An action code can't carry out ends the step (and what it showed is taken away again).
    if (!outcome.ok) return (refuse(outcome.code, what, outcome.message), false);
    if (io!.signal.aborted) return false;
    // The sentences waiting to be said with this part were checked against the gaps open when they came: a gap the part
    // makes may not give its answer away in them either. Such a sentence is never said.
    if (waiting.length && newGapIn(secrets, outcome.secrets)) {
      for (const w of waiting) {
        const leak = await leakProblem([w.text], outcome.state, outcome.secrets, deps.cas);
        if (!leak) continue;
        waiting = waiting.filter((x) => x !== w);
        return (refuse(leak.code, `Setningen «${w.text.slice(0, 80)}»`, leak.message), false);
      }
    }
    // Its own id, which a pointing names: the version alone can come to mean another step.
    const built: BoardStep = { ...outcome.part, id: randomUUID(), ...(part ? { part } : {}) };
    // A later part continues the step: the sentence, the heading and its colours went with the first.
    const sent: BoardStep = first ? built : { ...withoutHeading(built), si: "", colours: [] };
    // Never stored unless the client takes it: a part it refuses would leave the board it replays short.
    if (!boardStepSchema.safeParse(sent).success) {
      console.error("[tavla] a step part does not validate for the client");
      return (refuse("intern", what, "koden kunne ikke vise steget (prøv færre handlinger)"), false);
    }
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
    const heldProblem = deps.rightGap !== undefined ? null : (claims.map((t) => claimProblem([t], outcome.state) ?? unsupportedClaim([t], outcome.state)).find(Boolean) ?? null);
    io!.state.board = outcome.state;
    io!.state.secrets = outcome.secrets;
    if (prior) {
      prior.step = whole;
      prior.parts = part!;
      prior.complete = final;
      accepted[prior.index] = whole;
    } else {
      accepted.push(whole);
      active!.shown = {
        n,
        parts: part ?? 1,
        step: whole,
        index: accepted.length - 1,
        complete: final,
        before: { board, secrets },
        stopBefore: pendingStop,
        ...(heading ? { heading } : {}),
        from,
      };
      started = n;
      pendingStop = null;
      stats.steps++;
    }
    if (outcome.stop) pendingStop = outcome.stop;
    const version = sent.version;
    const makesGap = newGapIn(secrets, outcome.secrets);
    // The heading is shown too: no later gap may give it away.
    if (first && step.overskrift) shownTexts.push(step.overskrift);
    shownTexts.push(...exposedTexts(sent.ops, outcome.state));
    for (const w of waiting) if (!w.claim || (final && !heldProblem)) say(w.text, version);
    waiting = final ? [] : waiting.filter((w) => w.claim);
    if (first && step.si && !takenAway.delete(step.si)) say(step.si, version, { from: n });
    // The sentence was said with the step taken away, but not its prompts (they went with it): they go with this one.
    else if (first && step.si) withoutPrompts(step.si, n);
    // The prompts held go with the step that makes the gap (or shows the buttons) they ask about, once it is whole.
    if (makesGap || valg?.length) gapPending = true;
    if (final && gapPending) {
      gapPending = false;
      sayPrompts(version);
    }
    if (valg?.length) choices = true;
    lastVersion = version;
    lastPart = { n, part: part ?? 1 };
    io!.emit({ type: "step", step: sent, complete: final });
    stats.firstStepMs ??= elapsed();
    if (final) stats.firstFullStepMs ??= elapsed();
    if (heldProblem) return (refuse("påstand", "En setning før steget", heldProblem), false);
    return true;
  }

  /**
   * What of a step's line is whole while it is written: shown as it comes, once the sentence is known (it goes with
   * the first part) and unless the buttons came first (they go with the last).
   */
  async function stream(head: Record<string, unknown>, actions: readonly unknown[]) {
    if (typeof head.si !== "string" || "valg" in head) return;
    await advance(head, actions, false);
  }

  async function handlePartial(head: Record<string, unknown>, actions: unknown[], raw: string) {
    writing = raw;
    await stream(head, actions);
  }

  /**
   * A step's whole line: first what a stream would have shown of it before its last action (so a line that came whole
   * is shown exactly as one written in pieces), then the rest with the members written after `gjør`.
   */
  async function handleStep(value: unknown) {
    writing = null;
    // Without «gjør» the step has no actions (buttons only, say), as the format allows.
    if (!isRecord(value) || ("gjør" in value && !Array.isArray(value.gjør))) {
      const parsed = parseStep(value);
      return refuse("format", "Steget", `det følger ikke formatet: ${parsed.ok ? "gjør er ikke en liste" : parsed.message}`);
    }
    const head = headOf(value);
    const actions = (value.gjør ?? []) as unknown[];
    await stream(head, actions.slice(0, -1));
    if (refusal || stopped) return;
    // A heading can only go with the first part: written after the actions, it is too late once a part is shown.
    if ("overskrift" in value && !("overskrift" in head) && active?.line === lineNo && active.shown) {
      return refuse(
        "format",
        `Steget «${String(value.si).slice(0, 80)}» fra gjør[${active.shown.from + active.shown.step.gjør.length}]`,
        "«overskrift» må stå før «gjør» (det første i steget vises mens resten skrives)"
      );
    }
    const rest = { ...value };
    delete rest.gjør;
    await advance(rest, actions, true);
  }

  async function handle(item: ReadItem) {
    if (refusal || stopped || io!.signal.aborted) return;
    // A line counts before any part of it is shown, once: where the model's chunks break it doesn't matter.
    if (item.kind === "partial") {
      if (items + 1 > MAX_ANSWER_LINES) return refuse("lengde", "Svaret", `høyst ${MAX_ANSWER_LINES} linjer i et svar`);
      return handlePartial(item.head, item.actions, item.raw);
    }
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

  /**
   * Takes a step that broke off away again: the board goes back to what it was before the step's first part, as a last
   * part of the step (fields, marks and gaps it made are removed, what it replaced comes back), stored like any other.
   * False when it can't be (the parts then stay).
   */
  async function revert(shown: Shown, host: ExtIO<BoardTurnState, BoardEvent>): Promise<boolean> {
    const { board } = host.state;
    const back: BoardTurnState = structuredClone(shown.before);
    back.board.version = board.version + 1;
    const from = boardView(board);
    const to = boardView(back.board);
    const ops = diffViews(from, to);
    if (JSON.stringify(applyOps(from, ops)) !== JSON.stringify(to)) {
      console.error("[tavla] taking a step away does not rebuild the board");
      return false;
    }
    const step: BoardStep = { id: randomUUID(), version: back.board.version, n: shown.n, part: shown.parts + 1, si: "", colours: [], ops };
    if (!boardStepSchema.safeParse(step).success) return false;
    const saved = await deps.store.saveStep({ fromVersion: board.version, state: back.board, secrets: back.secrets, answerId: deps.answerId, step }).catch((error: unknown) => {
      console.error(`[tavla] saving a step failed: ${describeError(error)}`);
      return false;
    });
    if (!saved) return false;
    host.state.board = back.board;
    host.state.secrets = back.secrets;
    accepted.splice(shown.index, 1);
    takenAway.add(shown.step.si);
    // Its prompts never said go with it: the correction's step asks for what it shows.
    prompts = prompts.filter((p) => p.n !== shown.n);
    // A stop the step's substitution asked for goes with it.
    pendingStop = shown.stopBefore;
    lastVersion = step.version;
    lastPart = { n: shown.n, part: shown.parts + 1 };
    host.emit({ type: "step", step, complete: true });
    return true;
  }

  /**
   * The derivatives code held back while the answer was written go to the legend once it ends with no gap open: a last
   * part of the answer's last step (or a step of its own), stored like any other. Never while the answer streams.
   */
  async function release(host: ExtIO<BoardTurnState, BoardEvent>): Promise<void> {
    const { board, secrets } = host.state;
    const next = structuredClone(board);
    if (!releaseRoles(next, secrets)) return;
    next.version = board.version + 1;
    const from = boardView(board);
    const ops = diffViews(from, boardView(next));
    if (JSON.stringify(applyOps(from, ops)) !== JSON.stringify(boardView(next))) {
      console.error("[tavla] showing the roles held back does not rebuild the board");
      return;
    }
    const step: BoardStep = { id: randomUUID(), version: next.version, n: lastPart?.n ?? 1, ...(lastPart ? { part: lastPart.part + 1 } : {}), si: "", colours: [], ops };
    if (!boardStepSchema.safeParse(step).success) return;
    const saved = await deps.store.saveStep({ fromVersion: board.version, state: next, secrets, answerId: deps.answerId, step }).catch((error: unknown) => {
      console.error(`[tavla] saving a step failed: ${describeError(error)}`);
      return false;
    });
    if (!saved) return;
    host.state.board = next;
    lastVersion = step.version;
    lastPart = { n: step.n, part: step.part ?? 1 };
    host.emit({ type: "step", step, complete: true });
  }

  function correction(r: Refusal, state: BoardTurnState, reverted: boolean): string {
    const start = r.from ?? 0;
    const shownActions = r.cut ? (r.cut - start === 1 ? `gjør[${start}]` : `gjør[${start}]–gjør[${r.cut - 1}]`) : "";
    const cut = r.cut ? (reverted ? ` ${shownActions} ble vist, men er tatt bort fra tavla igjen: skriv steget på nytt, rettet.` : ` ${shownActions} står på tavla, og steget slutter der.`) : "";
    const left = Math.max(0, LIMITS.stepsPerAnswer - accepted.length);
    const shown = accepted.length ? ` ${accepted.length} steg står alt på tavla (se under). Svaret har plass til ${left} steg til.` : "";
    return [
      `[Koden] ${r.what} ble ikke vist: ${r.reason}.${cut}${shown}`,
      describeBoard(state.board, state.secrets),
      `Skriv bare det som kommer etter, som nye steg i samme format (én JSON-linje per steg, høyst ${LIMITS.actionsPerStep} handlinger), og rett det som ble avvist. Gjenta ikke det som står på tavla.`,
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
      startGaps ??= deps.gapsBefore ? new Set(deps.gapsBefore) : openGapKeys(host.state.secrets);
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
      // A claim still waiting when the message ends is refused like any other the board doesn't back (never dropped
      // without a word): the correction round says what code has shown. With no round left, nothing is released, and
      // an answer left empty gets the chat route's own sentence for one.
      if (!refusal && !stopped && !host.signal.aborted) {
        const { board } = host.state;
        const unbacked = waiting.filter((w) => w.claim && (claimProblem([w.text], board) ?? unsupportedClaim([w.text], board)));
        // With no correction round left, only those sentences go: the rest of the answer stands.
        if (unbacked.length && lastRound()) waiting = waiting.filter((w) => !unbacked.includes(w));
        else if (unbacked.length) {
          const w = unbacked[0];
          refuse("påstand", `Setningen «${w.text.slice(0, 80)}»`, (claimProblem([w.text], board) ?? unsupportedClaim([w.text], board))!);
        }
      }
      const r = refusal as Refusal | null;
      // What a step that broke off showed is taken away before anything else is said or written.
      const reverted = r?.revert && !host.signal.aborted ? await revert(r.revert, host) : false;
      // A step broken off is taken away (its prompts with it) or ends where it was cut: either way it is done.
      gapPending = false;
      const kept = lines.join("\n");
      reader = null;
      lines = [];
      writing = null;
      refusal = null;
      lineNo = 0;
      active = null;
      const corrects = Boolean(r) && !stopped && !host.signal.aborted && stats.corrections < maxCorrections && info.roundsLeft > 0;
      // The message ended without more steps: what waited for the board is said (a claim only if nothing refused it).
      if (!corrects) sayWaiting(!r && !stopped);
      // The answer is done: its prompts go with the gap the student will answer (or go, when that gap asks already).
      if (!corrects && info.stopReason !== "toolUse" && !host.signal.aborted) settlePrompts();
      // The answer is done (no correction round, no tool call to come): what code held back while it streamed shows.
      // Not in the reply to a right answer on the way to the task's (u′ before f′): the task goes on, and roles shown
      // now would hide again when its next gap opens (review 7, F4). A later turn that ends with no gap open shows them.
      const onTheWay = deps.rightGap !== undefined && Object.hasOwn(host.state.secrets.gaps, deps.rightGap) && !host.state.secrets.gaps[deps.rightGap].final;
      if (!corrects && info.stopReason !== "toolUse" && !host.signal.aborted && !onTheWay) await release(host);
      if (!r || !corrects) return;
      stats.corrections++;
      return { followUp: correction(r, host.state, reverted), keep: kept };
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

/**
 * Whether a sentence asks the student for something: a question, or a prompt to write or try («Skriv svaret.», «Prøv
 * igjen i luka.»). Such a sentence names what the student should answer, so it goes with the gap (settlePrompts).
 */
export function isPrompt(sentence: string): boolean {
  // As the student reads it: without Markdown's emphasis («**Hva blir f′?**») and the quotes or brackets around it.
  const s = sentence
    .replace(/[*_~`]+/g, "")
    .trim()
    .replace(/^[«"“'(\[]+|[»"”')\]]+$/gu, "")
    .trim();
  return s.endsWith("?") || /^(?:skriv|prøv|fyll|svar|regn|finn)(?![\p{L}\p{N}])/iu.test(s);
}

/** A text's sentences: cut after «.», «!» or «?», and the emphasis or quote that closes the sentence with it («?**»). */
export function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?][*_~»"”')\]]*)\s+/u);
}

/** The keys of the gaps open on the board (by instance). */
export function openGapKeys(secrets: BoardSecrets): Set<string> {
  return new Set(Object.entries(secrets.gaps).flatMap(([id, g]) => (g.answered ? [] : [g.key ?? `id:${id}`])));
}

/** A sentence's words, lower case, without maths delimiters and punctuation. */
function wordsOf(sentence: string): string[] {
  return sentence.toLowerCase().replace(/[$\\{}]/g, " ").split(/[^\p{L}\p{N}′']+/u).filter(Boolean);
}

/**
 * Whether two sentences are nearly the same: the same words; four words or more with at least 80 % of them shared;
 * or a run of six words or more in the same order that makes up most of the shorter one (the same sentence reworded at its ends).
 */
function nearlySame(a: string[], b: string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  const shared = [...setA].filter((w) => setB.has(w)).length;
  const union = setA.size + setB.size - shared;
  if (shared === union) return true;
  if (Math.min(setA.size, setB.size) >= 4 && shared / union >= 0.8) return true;
  const run = longestRun(a, b);
  return run >= 6 && run >= 0.6 * Math.min(a.length, b.length);
}

/** The length of the longest run of words two sentences have in the same order. */
function longestRun(a: string[], b: string[]): number {
  let best = 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (const word of a) {
    const current = new Array<number>(b.length + 1).fill(0);
    b.forEach((other, j) => {
      if (word === other) best = Math.max(best, (current[j + 1] = previous[j] + 1));
    });
    previous = current;
  }
  return best;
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
