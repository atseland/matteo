/**
 * Practice on the board v2: when the student closes a task's last gap, code offers «Prøv en lignende» (and, after two
 * right answers in a row, «Litt vanskeligere»); taking it is a code step before the model, like a gap's answer. Code
 * draws a variant of the finished task's template (templates.ts), computes its answer with the CAS, and puts it on a
 * fresh board through the same executor as the tutor's steps (validated, CAS-checked, the fasit guarded). The tutor
 * then only reads «[Ny oppgave: …]» and says a sentence or two.
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../../cas";
import type { Action } from "../../lang";
import type { BoardStep } from "../../stream";
import { budgetedCas, type CasBudget } from "../budget";
import { executeStep } from "../executor";
import { giacCas } from "../giac";
import type { BoardSecrets, BoardState } from "../state";
import type { MessageUi, PracticeChoice, PracticeOfferUi, PracticeTaskUi } from "@/lib/ui-types";
export { PRACTICE_LABELS } from "@/lib/ui-types";
import { detectTemplate, type Detected } from "./detect";
import { rightInARow, type PracticeHistory } from "./history";
import { drawVariant, isTemplateId, MAX_LEVEL, randomRng, topicOf, type Level, type Rng, type TemplateId } from "./templates";

export { practiceHistory, rightInARow, type PracticeHistory } from "./history";
export { TEMPLATE_IDS, type TemplateId } from "./templates";
export { practiceTask, savePracticeTasks, type StoredPracticeTask } from "./store";

/** How long code may make the offer's tasks for (after the tutor's sentence). */
export const OFFER_MS = 3000;

/**
 * The CAS for making an offer's tasks: what is left of the answer's budget (never a fresh one), stopped by the answer's
 * stop and after `ms`.
 */
export function offerCas(budget: CasBudget, stop: AbortSignal, ms = OFFER_MS): Cas {
  return budgetedCas(giacCas({ timeoutMs: ms, signal: AbortSignal.any([stop, AbortSignal.timeout(ms)]) }), budget);
}

/** Right answers in a row before a harder task is offered. */
export const HARDER_AFTER = 2;

/**
 * Whether the answer in gap `gap` finished the task: that gap holds the task's final answer (the tutor's `svar`), it is
 * answered, and no gap is open. An answer in a gap for a step on the way (2x = □ before x = □) never finishes it, also
 * when an earlier task's answer still stands answered on the board.
 */
export function taskClosed(secrets: BoardSecrets, gap: string): boolean {
  const answered = Object.hasOwn(secrets.gaps, gap) ? secrets.gaps[gap] : undefined;
  return Boolean(answered?.final && answered.answered) && Object.values(secrets.gaps).every((g) => g.answered);
}

/** The board's task text (its `oppgave` field), if it has one. */
function taskText(state: BoardState): string | null {
  const field = state.fields.find((f) => f.kind === "ferdig" && f.view.kind === "oppgave");
  return field?.kind === "ferdig" && field.view.kind === "oppgave" ? field.view.text : null;
}

/** The template and level of the task on the board: the practice task code gave, or what the board shows (level 1). */
function finishedTask(state: BoardState, history: PracticeHistory, detected: Detected | null): { template: TemplateId; level: Level } | null {
  const text = taskText(state);
  const given = text ? history.tasks.findLast((t) => t.task === text) : undefined;
  if (given && isTemplateId(given.template)) return { template: given.template, level: clampLevel(given.level) };
  return detected ? { template: detected.template, level: 1 } : null;
}

const clampLevel = (n: number): Level => (n >= 3 ? 3 : n <= 1 ? 1 : 2);

/** An offer, and the task code made and checked for each of its choices (kept on the server: store.ts). */
export type PracticeOfferMade = { offer: PracticeOfferUi; variants: Partial<Record<PracticeChoice, PracticeTask>> };

/**
 * What code offers after the task on the board was finished: a task like it, and a harder one after two right answers
 * in a row (the history includes the answer just given). Each choice is offered only when code could make and check a
 * new variant for it on this board (a template's variants run out); that variant is what the press puts on the board,
 * as it is. The offer holds the board's version, so it is taken only while the board is as it was. Null when nothing is
 * left to offer, and when `signal` stops it (the answer was stopped).
 */
export async function practiceOffer(
  stored: { board: BoardState; secrets: BoardSecrets },
  history: PracticeHistory,
  cas: Cas,
  {
    rng = randomRng,
    signal,
    gap,
  }: {
    rng?: Rng;
    signal?: AbortSignal;
    /** The gap whose answer finished the task: the task is read from its field. */
    gap?: string;
  } = {}
): Promise<PracticeOfferMade | null> {
  // Read once: a limit task asks the CAS, out of what is left of the answer's budget.
  const detected = await detectTemplate(stored.board, cas, gap && Object.hasOwn(stored.secrets.gaps, gap) ? stored.secrets.gaps[gap] : undefined);
  const task = finishedTask(stored.board, history, detected);
  if (!task) return null;
  const choices: PracticeChoice[] = ["lignende"];
  if (rightInARow(history.verdicts) >= HARDER_AFTER && task.level < MAX_LEVEL) choices.push("vanskeligere");
  const options: PracticeChoice[] = [];
  const variants: PracticeOfferMade["variants"] = {};
  for (const choice of choices) {
    if (signal?.aborted) return null;
    const made = await buildPractice(stored, task, choice, history, cas, rng, detected);
    if (!made.ok) continue;
    options.push(choice);
    variants[choice] = made;
  }
  if (!options.length || signal?.aborted) return null;
  return {
    offer: { kind: "ovelse", id: randomUUID(), template: task.template, level: task.level, options, version: stored.board.version },
    variants,
  };
}

/** Whether an offer stored with an answer is one the student can take with this choice, on the board as it is now. */
export function offerFor(ui: readonly MessageUi[], offerId: string, choice: PracticeChoice, boardVersion: number): PracticeOfferUi | null {
  const offer = ui.find((u): u is PracticeOfferUi => u.kind === "ovelse" && u.id === offerId);
  if (!offer || !offer.options.includes(choice) || !isTemplateId(offer.template)) return null;
  return offer.version === boardVersion ? offer : null;
}

export type PracticeRefusal = { ok: false; status: number; message: string };
export type PracticeTask = { ok: true; state: BoardState; secrets: BoardSecrets; step: BoardStep; ui: PracticeTaskUi };

/** How many variants are tried when the board's guard refuses one (a number in the task gives the answer away). */
const ATTEMPTS = 4;

/**
 * The practice task on a fresh board: a variant of the offer's template (one level up for «vanskeligere») that this
 * conversation hasn't had, run through the executor as one step (tøm, the task, the working area, the gap).
 */
export async function buildPractice(
  stored: { board: BoardState; secrets: BoardSecrets },
  offer: Pick<PracticeOfferUi, "template" | "level">,
  choice: PracticeChoice,
  history: PracticeHistory,
  cas: Cas,
  rng: Rng = randomRng,
  /** The finished task as detect.ts read it, to know its variant; read from the board when not given. */
  detected?: Detected | null
): Promise<PracticeTask | PracticeRefusal> {
  if (!isTemplateId(offer.template)) return { ok: false, status: 409, message: "Denne øvingen finnes ikke lenger." };
  const template = offer.template;
  const level = clampLevel(choice === "vanskeligere" ? offer.level + 1 : offer.level);
  // Never the same variant twice in a conversation, nor the task just finished.
  const used = new Set(history.tasks.map((t) => t.key));
  const finished = (detected === undefined ? await detectTemplate(stored.board, cas) : detected)?.key;
  if (finished) used.add(finished);
  for (let i = 0; i < ATTEMPTS; i++) {
    const variant = await drawVariant(template, level, used, cas, rng);
    if (!variant) break;
    used.add(variant.key);
    const actions: Action[] = [{ type: "tøm" }, ...variant.actions];
    const outcome = await executeStep(stored.board, stored.secrets, { overskrift: "Ny oppgave", si: "", gjør: actions }, cas, { earlier: [], n: 1 });
    if (!outcome.ok) {
      // The guard refused it (or the CAS couldn't check it): another variant. Out of budget, nothing more is tried.
      if (outcome.code === "budsjett") break;
      continue;
    }
    const block = `[Ny oppgave: koden har tømt tavla og satt opp en ${choice === "vanskeligere" ? "litt vanskeligere" : "lignende"} oppgave om ${topicOf(template)}: «${variant.task}» Eleven svarer i luka l.]`;
    return {
      ok: true,
      state: outcome.state,
      secrets: outcome.secrets,
      step: { ...outcome.part, id: randomUUID() },
      ui: { kind: "oving", template, level, key: variant.key, task: variant.task, block },
    };
  }
  return { ok: false, status: 409, message: "Jeg fant ingen ny variant av denne oppgaven. Spør gjerne om noe annet." };
}
