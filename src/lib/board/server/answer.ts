/**
 * The student's answer in a gap («luke»), as a code step before the model writes (no model round, a CAS call or two).
 * Code checks the answer with the CAS against the gap's fasit (or, without one, the filled-in line against the line
 * before it) and writes the student's answer into the line. Only an answer the CAS finds right marks the gap
 * answered, so the guard stops watching its fasit; after a wrong or undecided one the fasit stays guarded. A line that holds gets the ✓; one that doesn't gets a ring in the focus colour with «holder ikke», never red.
 * Code says no sentence of its own: the tutor's sentence comes after, with the result in the student's message.
 */
import type { Cas } from "../cas";
import { checkAnswer, checkStep, definitions } from "../check";
import { boardViewSchema } from "../content";
import { GAP, parseExpr, toGiac } from "../expr";
import { applyOps, diffViews, type BoardStep } from "../stream";
import { addressLine } from "../terms";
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

/** The result as the tutor reads it after the student's message. */
export function describeGapAnswer(gap: string, answer: string, verdict: GapVerdict): string {
  return `[Luka ${gap}: eleven skrev ${answer}; CAS: ${WORDS[verdict]}]`;
}

export async function answerGap(
  state: BoardState,
  secrets: BoardSecrets,
  gapId: string,
  typed: string,
  /** The board's version the student answered on: a gap is one gap only on the board it was shown on. */
  shown: number,
  cas: Cas
): Promise<({ ok: true } & GapAnswer) | GapRefusal> {
  const closed: GapRefusal = { ok: false, reason: "lukket", message: "Luka er ikke åpen lenger." };
  // Another device moved the board on (and may have made a new gap with the same id): this answer was to the old one.
  if (shown !== state.version) return { ok: false, reason: "endret", message: "Tavla er endret siden du svarte. Se på tavla og svar på nytt." };
  const gap = Object.hasOwn(secrets.gaps, gapId) ? secrets.gaps[gapId] : undefined;
  if (!gap || gap.answered) return closed;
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
  // The student's answer stands in the line, as the student's: ✓ when it holds, ringed when it doesn't.
  nextField.lines[index] = { source: filled, role: "elev", check: verdict, dels: [], ...(line.rel ? { rel: line.rel } : {}) };
  if (verdict === "feil") {
    let id: string;
    do id = `m${++next.counter}`;
    while (next.marks.some((m) => m.id === id) || next.fields.some((f) => f.id === id));
    next.marks.push({ kind: "ring", id, target: lineId, text: "holder ikke", byCode: true });
  }
  // Solved only when the CAS says so: until then the guard keeps the fasit from the tutor's words.
  nextSecrets.gaps[gapId] = verdict === "ok" ? { ...gap, answered: true } : gap;
  next.version = state.version + 1;

  const before = boardView(state);
  const after = boardView(next);
  if (!boardViewSchema.safeParse(after).success) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  const ops = diffViews(before, after);
  if (JSON.stringify(applyOps(before, ops)) !== JSON.stringify(after)) return { ok: false, reason: "intern", message: "Svaret kunne ikke vises på tavla." };
  const step: BoardStep = { version: next.version, n: 1, si: "", colours: [], ops: [...ops, { op: "uthev", target: lineId }] };
  return { ok: true, state: next, secrets: nextSecrets, step, verdict, answer, line: lineId };
}
