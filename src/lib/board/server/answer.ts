/**
 * The student's answer in a gap («luke»), as a code step before the model writes (no model round, a CAS call or two).
 * Code checks the answer with the CAS against the gap's fasit (or, without one, the filled-in line against the line
 * before it). A right answer goes into the line with the ✓ and marks the gap answered, so the guard stops watching
 * its fasit; a wrong or undecided one stands beside the gap («holder ikke» in the focus colour, never red), the gap
 * stays open to answer again, and the fasit stays guarded. An answer names the gap's instance (`key`), so an answer
 * to a gap that has since been replaced is turned away.
 * Code says no sentence of its own: the tutor's sentence comes after, with the result in the student's message.
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../cas";
import { checkAnswer, checkStep, definitions } from "../check";
import { boardViewSchema } from "../content";
import { GAP, parseExpr, toGiac } from "../expr";
import { gapExpression } from "../gap-input";
import { applyOps, diffViews, type BoardStep } from "../stream";
import { addressLine } from "../terms";
import { holdBackRoles } from "./held";
import { boardView, isLineField, rolesOf, type BoardSecrets, type BoardState } from "./state";

export type GapVerdict = "ok" | "feil" | "uavklart";

/** What a gap's answer became: the board after it, the step that shows it, and what the CAS found. */
export type GapAnswer = {
  state: BoardState;
  secrets: BoardSecrets;
  step: BoardStep;
  verdict: GapVerdict;
  /** The answer as Giac text (what the tutor reads), and the line it was written into. */
  answer: string;
  line: string;
};

/** The longest answer a gap takes (the input allows the same). */
export const MAX_GAP_ANSWER = 200;

/** What the student is told when the answer can't be used: calm words, never the error colour on the board. */
export type GapRefusal = { ok: false; reason: "lukket" | "endret" | "uleselig" | "intern"; message: string };

const WORDS: Record<GapVerdict, string> = { ok: "lik fasit", feil: "ikke lik fasit", uavklart: "kunne ikke avgjøre" };

/**
 * The result as the tutor reads it after the student's message. `closed`: the answer closed the board's last open
 * gap, so the task is done (the tutor sums up the rule; code offers a task like it).
 */
export function describeGapAnswer(gap: string, answer: string, verdict: GapVerdict, closed = false): string {
  return `[Luka ${gap}: eleven skrev ${answer}; CAS: ${WORDS[verdict]}${closed ? "; alle lukene er løst, oppgaven er ferdig" : ""}]`;
}

/**
 * The checks on an answer that need no CAS: the gap is open, it is the instance the student answered, and the answer
 * reads. Cheap, so the route runs it before any of the demo's answers is spent; `answerGap` runs it again.
 */
export function gapProblem(state: BoardState, secrets: BoardSecrets, gapId: string, typed: string, key: string): GapRefusal | null {
  const read = readGapAnswer(state, secrets, gapId, typed, key);
  return "ok" in read ? read : null;
}

function readGapAnswer(state: BoardState, secrets: BoardSecrets, gapId: string, typed: string, key: string) {
  const closed: GapRefusal = { ok: false, reason: "lukket", message: "Luka er ikke åpen lenger." };
  const gap = Object.hasOwn(secrets.gaps, gapId) ? secrets.gaps[gapId] : undefined;
  if (!gap || gap.answered) return closed;
  // A gap made later with the same id (another device): this answer was to the one before it.
  const changed: GapRefusal = { ok: false, reason: "endret", message: "Tavla er endret siden du svarte. Se på tavla og svar på nytt." };
  if (!gap.key || gap.key !== key) return changed;
  const field = state.fields.find((f) => f.id === gap.field);
  if (!field || !isLineField(field)) return closed;
  const index = field.lines.findIndex((l) => l.gap === gapId);
  const line = field.lines[index];
  if (!line?.source) return closed;

  const roles = rolesOf(state);
  const names = new Set(roles.map((r) => r.family));
  const text = typed.trim();
  const unreadable: GapRefusal = { ok: false, reason: "uleselig", message: "Jeg klarer ikke å lese svaret i luka. Skriv det på nytt." };
  if (!text || text.length > MAX_GAP_ANSWER || text.includes(GAP)) return unreadable;
  const parsed = parseExpr(text, { names });
  if (!parsed.ok) return unreadable;
  const answer = toGiac(parsed.node);
  const filled = line.source.replaceAll(GAP, `(${answer})`);
  const lineId = gap.line;
  const addressed = addressLine(lineId, filled, { roles });
  if (!addressed.ok) return unreadable;
  return { gap, field, index, line: line as typeof line & { source: string }, roles, names, answer, filled, lineId };
}

export async function answerGap(
  state: BoardState,
  secrets: BoardSecrets,
  gapId: string,
  typed: string,
  /** The gap's instance as the student's board showed it (the key on its line). */
  key: string,
  cas: Cas
): Promise<({ ok: true } & GapAnswer) | GapRefusal> {
  const closed: GapRefusal = { ok: false, reason: "lukket", message: "Luka er ikke åpen lenger." };
  const read = readGapAnswer(state, secrets, gapId, typed, key);
  if ("ok" in read) return read;
  const { gap, field, index, line, roles, names, answer, filled, lineId } = read;

  let verdict: GapVerdict;
  if (gap.fasit) {
    verdict = (await checkAnswer(answer, gap.fasit, cas, { names, roles })).status;
  } else if (field.kind === "utregning") {
    const before = field.lines.slice(0, index).filter((l) => l.source !== null && l.role !== "regel" && !l.gap).map((l) => l.source!);
    const check = await checkStep(before.at(-1) ?? null, filled, cas, { defs: definitions(before, names), names, roles });
    verdict = check.status;
  } else {
    verdict = "uavklart";
  }

  const next: BoardState = structuredClone(state);
  const nextSecrets: BoardSecrets = structuredClone(secrets);
  const nextField = next.fields.find((f) => f.id === field.id);
  if (!nextField || !isLineField(nextField)) return closed;
  if (verdict === "ok") {
    // The student's answer stands in the line, as the student's, with the ✓; the gap is solved.
    nextField.lines[index] = { source: filled, role: "elev", check: "ok", dels: [], ...(line.rel ? { rel: line.rel } : {}) };
    nextSecrets.gaps[gapId] = { ...gap, answered: true };
  } else {
    // Not right (or not decided): the gap stays open to answer again, the attempt beside it, and the fasit guarded.
    nextField.lines[index] = { ...line, attempt: { source: answer, check: verdict } };
  }
  // A role held back for this gap shows once the gap is answered.
  await holdBackRoles(next, nextSecrets, cas);
  next.version = state.version + 1;

  const before = boardView(state);
  const after = boardView(next);
  if (!boardViewSchema.safeParse(after).success) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  const ops = diffViews(before, after);
  if (JSON.stringify(applyOps(before, ops)) !== JSON.stringify(after)) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  // Its own id, which a pointing names, like every step stored.
  const step: BoardStep = { id: randomUUID(), version: next.version, n: 1, si: "", colours: [], ops: [...ops, { op: "uthev", target: lineId }] };
  return { ok: true, state: next, secrets: nextSecrets, step, verdict, answer, line: lineId };
}

/**
 * A message typed in the chat that answers the task's open answer gap: code checks it there, as if it were typed in the
 * gap (the same board, the same closing), so the tutor never judges a final answer on its own. Only when the one open
 * gap holds the task's answer (`svar`) for the whole right side of its line (x = □), and the message reads as maths: a
 * bare expression, or the line's own left side = an expression, read as the gap's input reads it (0,5 and x²). `key` is
 * the gap the student's page showed (the board may have moved on from the other device): another gap, or none, and it
 * is an ordinary message. Null otherwise: an ordinary message.
 */
export function chatGapAnswer(
  state: BoardState,
  secrets: BoardSecrets,
  text: string,
  key: string | undefined
): { gap: string; answer: string; key: string } | null {
  const open = Object.entries(secrets.gaps).filter(([, g]) => !g.answered);
  if (open.length !== 1) return null;
  const [gapId, gap] = open[0];
  if (!gap.final || !gap.key || gap.key !== key) return null;
  const field = state.fields.find((f) => f.id === gap.field);
  const source = field && isLineField(field) ? field.lines.find((l) => l.gap === gapId)?.source : undefined;
  const whole = source?.replace(/\s+/g, "").match(new RegExp(`^(.+)=${GAP}$`));
  if (!whole) return null;
  const names = new Set(rolesOf(state).map((r) => r.family));
  let typed = text.trim().replace(/[.!]+$/, "").trim();
  const sides = typed.split("=");
  if (sides.length > 2) return null;
  if (sides.length === 2) {
    const left = parseExpr(gapExpression(sides[0]), { names });
    const own = parseExpr(whole[1], { names });
    if (!left.ok || !own.ok || toGiac(left.node) !== toGiac(own.node)) return null;
    typed = sides[1].trim();
  }
  typed = gapExpression(typed);
  return gapProblem(state, secrets, gapId, typed, gap.key) ? null : { gap: gapId, answer: typed, key: gap.key };
}
