/**
 * The student's answer in a gap («luke»), as a code step before the model writes (no model round, a CAS call or two).
 * Code checks the answer with the CAS against the gap's fasit (or, without one, the filled-in line against the line
 * before it). A right answer goes into the line with the ✓ and marks the gap answered, so the guard stops watching
 * its fasit; a wrong or undecided one stands beside the gap («holder ikke» in the focus colour, never red), the gap
 * stays open to answer again, and the fasit stays guarded. An answer names the gap's instance (`key`), so an answer
 * to a gap that has since been replaced is turned away. The student may write the fragment, the whole side or the whole
 * equation (gap-reading.ts): each reading is tried, and the first that holds is the answer.
 * Code says no sentence of its own: the tutor's sentence comes after, with the result in the student's message.
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../cas";
import { checkAnswer, checkStep, definitions, partOfAnswer, simplifiesEqual } from "../check";
import { boardViewSchema } from "../content";
import { GAP, parseLine, toGiac, type CasNode } from "../expr";
import { boardVariables, leftSideBefore, openGaps, readGapAnswer, type GapReading } from "../gap-reading";
import { applyOps, diffViews, type BoardStep } from "../stream";
import { addressLine, lineId as lineIdOf } from "../terms";
import { releaseRoles } from "./held";
import { boardView, isLineField, isStepSource, rolesOf, type BoardSecrets, type BoardState } from "./state";

export type GapVerdict = "ok" | "feil" | "uavklart";

/** What a gap's answer became: the board after it, the step that shows it, and what the CAS found. */
export type GapAnswer = {
  state: BoardState;
  secrets: BoardSecrets;
  step: BoardStep;
  verdict: GapVerdict;
  /** The reading's answer as Giac text (the fragment, or the whole side), and the line it was written into. */
  answer: string;
  /** What the student wrote, as Giac text: what the tutor reads and the student's message shows. */
  typed: string;
  line: string;
  /** Not the answer, but a part of it (a term, or some of a term's factors): the tutor is told, code says nothing. */
  part: boolean;
};

export { MAX_GAP_ANSWER } from "../gap-reading";

/** What the student is told when the answer can't be used: calm words, never the error colour on the board. */
export type GapRefusal = { ok: false; reason: "lukket" | "endret" | "uleselig" | "intern"; message: string };

const WORDS: Record<GapVerdict, string> = { ok: "lik fasit", feil: "ikke lik fasit", uavklart: "kunne ikke avgjøre" };

/**
 * The result as the tutor reads it after the student's message. `closed`: the answer closed the board's last open
 * gap, so the task is done (the tutor sums up the rule; code offers a task like it).
 */
export function describeGapAnswer(gap: string, answer: string, verdict: GapVerdict, closed = false, part = false): string {
  const said = part ? "; eleven svarte med en del av svaret (et ledd eller en faktor i fasiten), ikke det hele luka spør etter" : "";
  return `[Luka ${gap}: eleven skrev ${answer}; CAS: ${WORDS[verdict]}${said}${closed ? "; alle lukene er løst, oppgaven er ferdig" : ""}]`;
}

/**
 * The checks on an answer that need no CAS: the gap is open, it is the instance the student answered, and the answer
 * reads. Cheap, so the route runs it before any of the demo's answers is spent; `answerGap` runs it again.
 */
export function gapProblem(state: BoardState, secrets: BoardSecrets, gapId: string, typed: string, key: string): GapRefusal | null {
  const read = readAnswer(state, secrets, gapId, typed, key);
  return "ok" in read ? read : null;
}

/**
 * Whether a gap is open on the stored board as the student's page showed it: the same instance (its key, made by one
 * step and never again), on a line that reads the same (its text, and the left side it goes on from). Steps stored
 * after it that leave the gap and its line alone (a sub-goal behind «Neste», a note) don't change what the answer means.
 */
export function gapAsShown(state: BoardState, gapId: string, key: string, source: string, lhs: string | null): boolean {
  const open = openGaps(boardView(state)).find((g) => g.gap === gapId && g.key === key);
  return Boolean(open && open.source === source && open.lhs === lhs);
}

function readAnswer(state: BoardState, secrets: BoardSecrets, gapId: string, typed: string, key: string) {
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
  const unreadable: GapRefusal = { ok: false, reason: "uleselig", message: "Jeg klarer ikke å lese svaret i luka. Skriv det på nytt." };
  const lhs = leftSideBefore(
    field.lines.map((l) => l.source),
    index,
    names
  );
  const variables = boardVariables(
    state.fields.flatMap((f) => (isLineField(f) ? f.lines.map((l) => l.source) : [])),
    names
  );
  const read = readGapAnswer(line.source, typed, { names, lhs, variables });
  // Only the readings code can write into the line.
  const readings = read?.readings.filter((r) => addressLine(gap.line, r.filled, { roles }).ok) ?? [];
  if (!read || readings.length === 0) return unreadable;
  return { gap, field, index, line: line as typeof line & { source: string }, roles, names, typed: read.typed, readings, lineId: gap.line };
}

export async function answerGap(
  state: BoardState,
  secrets: BoardSecrets,
  gapId: string,
  /** What the student wrote: the fragment, the whole side, or the whole equation (gap-reading.ts). */
  typed: string,
  /** The gap's instance as the student's board showed it (the key on its line). */
  key: string,
  cas: Cas
): Promise<({ ok: true } & GapAnswer) | GapRefusal> {
  const closed: GapRefusal = { ok: false, reason: "lukket", message: "Luka er ikke åpen lenger." };
  const read = readAnswer(state, secrets, gapId, typed, key);
  if ("ok" in read) return read;
  const { gap, field, index, line, roles, names, typed: written, readings, lineId } = read;

  const sideOf = (source: string) => {
    const parsed = parseLine(source, { names, gap: true });
    if (!parsed.ok) return null;
    const node = parsed.line.node;
    return toGiac(node.t === "rel" ? (node.xs.find((x) => toGiac(x).includes(GAP)) ?? node) : node);
  };
  const verdictOf = async (reading: GapReading): Promise<GapVerdict> => {
    if (gap.fasit) {
      // The fragment against the fasit; a whole side against the side with the fasit in the gap.
      const side = reading.kind === "side" ? sideOf(line.source) : null;
      if (reading.kind === "side" && !side) return "uavklart";
      const fasit = side ? side.replaceAll(GAP, `(${gap.fasit})`) : gap.fasit;
      return (await checkAnswer(reading.answer, fasit, cas, { names, roles })).status;
    }
    if (field.kind === "utregning") {
      const before = field.lines.slice(0, index).filter(isStepSource).map((l) => l.source);
      return (await checkStep(before.at(-1) ?? null, reading.filled, cas, { defs: definitions(before, names), names, roles })).status;
    }
    return "uavklart";
  };
  // The readings in order; the first that holds is the answer, and when none does, the verdict is the first one's.
  let chosen = readings[0];
  let verdict: GapVerdict = await verdictOf(chosen);
  for (const reading of readings.slice(1)) {
    if (verdict === "ok") break;
    if ((await verdictOf(reading)) === "ok") {
      chosen = reading;
      verdict = "ok";
    }
  }
  const { answer, filled } = chosen;
  // A fragment that isn't the fasit but a part of it (6x for 6x·e^{3x²}: the exponent's derivative, asked for in
  // words while the gap wants all of f′(x)): one more CAS call, so the tutor can say what the gap asks for.
  const part = verdict === "feil" && Boolean(gap.fasit) && chosen.kind === "luke" && (await partOfAnswer(answer, gap.fasit!, cas, { names, roles }));

  const next: BoardState = structuredClone(state);
  const nextSecrets: BoardSecrets = structuredClone(secrets);
  const nextField = next.fields.find((f) => f.id === field.id);
  if (!nextField || !isLineField(nextField)) return closed;
  if (verdict === "ok") {
    // The student's answer stands in the line, as the student's, with the ✓; the gap is solved.
    nextField.lines[index] = { source: filled, role: "elev", check: "ok", dels: [], ...(line.rel ? { rel: line.rel } : {}) };
    nextSecrets.gaps[gapId] = { ...gap, answered: true };
    // The lines this answer solves: its own, and each whose missing part it fills (below).
    const solved = [lineId];
    // A box code drew where something was missing shows what was, in whatever field, once a right answer completed
    // its line: the box's line with the missing part in it, by the CAS.
    for (const f of next.fields.filter(isLineField)) {
      for (const [i, l] of f.lines.entries()) {
        const id = lineIdOf(f.id, i + 1);
        const value = nextSecrets.missing?.[id];
        if (!l.missing || l.missing.filled || !value) continue;
        if (await completesBox(filled, l.missing.shown.replaceAll(GAP, `(${value})`), names, cas)) {
          l.missing = { ...l.missing, filled: value };
          solved.push(id);
        }
      }
    }
    // A hint by a solved line (a note, a sticky note: «bruk potensregelen») has done its work.
    const on = (p: string | undefined) => p !== undefined && solved.some((id) => p === id || p.startsWith(`${id}.`));
    next.marks = next.marks.filter((m) => !(m.kind === "lapp" && on(m.target)));
    next.fields = next.fields.filter((f) => !(f.kind === "ferdig" && f.view.kind === "notat" && on(f.view.at)));
  } else {
    // Not right (or not decided): the gap stays open to answer again, the attempt beside it, and the fasit guarded.
    nextField.lines[index] = { ...line, attempt: { source: answer, check: verdict } };
  }
  // The roles held back show once the task's answer is in and no gap is open. After a step on the way (u′ before f′),
  // they wait for a later turn that ends with no gap open (not the tutor's reply to this answer): shown now, they would
  // hide again when the next gap opens (smoke 4).
  if (verdict === "ok" && gap.final) releaseRoles(next, nextSecrets);
  next.version = state.version + 1;

  const before = boardView(state);
  const after = boardView(next);
  if (!boardViewSchema.safeParse(after).success) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  const ops = diffViews(before, after);
  if (JSON.stringify(applyOps(before, ops)) !== JSON.stringify(after)) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  // Its own id, which a pointing names, like every step stored.
  const step: BoardStep = { id: randomUUID(), version: next.version, n: 1, si: "", colours: [], ops: [...ops, { op: "uthev", target: lineId }] };
  return { ok: true, state: next, secrets: nextSecrets, step, verdict, answer, typed: written, line: lineId, part };
}

/**
 * Whether a line a right answer completed is a box's line with what was missing in it: the same left side (when both
 * have one) and, by the CAS, the same right side.
 */
async function completesBox(done: string, box: string, names: ReadonlySet<string>, cas: Cas): Promise<boolean> {
  const a = parseLine(done, { names });
  const b = parseLine(box, { names });
  if (!a.ok || !b.ok) return false;
  const sides = (n: CasNode) => (n.t === "rel" ? n.xs : [n]);
  const [x, y] = [sides(a.line.node), sides(b.line.node)];
  if (x.length > 1 && y.length > 1 && toGiac(x[0]) !== toGiac(y[0])) return false;
  return simplifiesEqual(x.at(-1)!, y.at(-1)!, cas);
}
