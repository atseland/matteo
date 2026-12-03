/**
 * The student's own work, written in the text of a message («Jeg deriverte f(x) = x^2 · e^x og fikk f'(x) = 2x · e^x.
 * Er det riktig?»), put on the board by code before the tutor answers: the first thing on the board comes in well
 * under a second instead of after the model's first step. Code finds the lines, checks each against the one before it
 * with the CAS (as the tutor's `elevarbeid` is checked: the first that doesn't hold gets code's ring) and writes them
 * with the student's message. The tutor is told the lines are there and doesn't write them again.
 *
 * It reads narrowly, so it never puts something on the board the student didn't write: only when the message says
 * the student did or got something («fikk», «kom fram til», …) and holds at least two equations, each of which reads
 * whole as maths. Anything else is left to the tutor. The text needs no approval, unlike a photo's reading: it is what
 * the student typed.
 *
 * Code never calls a right line wrong. Roots written one by one («x = 2 og x = 3») are one solution set
 * (`x = 2 or x = 3`). Where the link between two lines is unclear, the line gets no verdict (uavklart) instead of
 * «holder ikke»: a root that is a root of the equation but not all of them, and an equation after a solved line (a new
 * task, not a step from the answer).
 */
import { randomUUID } from "node:crypto";
import { giac, type Cas } from "../cas";
import { boardViewSchema } from "../content";
import { freeNames, parseLine, toCas, type CasNode } from "../expr";
import { LIMITS, parseStep } from "../lang";
import { normaliseLine, readSheetLine } from "../sheet";
import { applyOps, diffViews, type BoardOp, type BoardStep } from "../stream";
import { executeStep } from "./executor";
import { boardView, isLineField, type BoardSecrets, type BoardState } from "./state";

/** Words that say the lines are the student's own: what they did or got. */
const OWN_WORK =
  /(^|[^a-zæøå])(fikk|fått|får jeg|kom (fram|frem) til|kommet (fram|frem) til|svaret (mitt|ble|blir)|mitt svar|jeg (har )?(derivert|deriverte|regnet|løst|løste|funnet|fant|integrert|forkortet|faktorisert|ganget ut))([^a-zæøå]|$)/i;

/** A word that is maths: has a digit, an operator, a bracket or a prime, or is one letter (x, e; not «i» or «å»). */
const isMaths = (word: string) => /[0-9=+\-*/^()'<>]/.test(word) || /^[a-hj-zA-Z]$/.test(word);

/** How sentences end around maths: stripped from a word, and the line ends there. */
const END = /[.,;:!?]+$/;

/** The text with the signs a keyboard or phone gives for maths in Giac's ASCII (·, ×, −, ², ′). */
const normalise = (text: string) => normaliseLine(text.replace(/[·×]/g, "*").replace(/[−–]/g, "-"));

/**
 * The lines of maths in a message, as the student wrote them and in order: each a run of maths words that holds an
 * equation and reads whole as a line. Null when the message doesn't say the student did the work, or has fewer than
 * two such lines.
 */
export function workInMessage(text: string): string[] | null {
  if (!OWN_WORK.test(text)) return null;
  const words = normalise(text).split(" ");
  const runs: string[][] = [];
  let run: string[] = [];
  const close = () => {
    if (run.length) runs.push(run);
    run = [];
  };
  for (const raw of words) {
    const word = raw.replace(/^[«"“”]+|[»"“”]+$/g, "").replace(END, "").replace(/[»"“”]+$/g, "");
    if (word && isMaths(word)) run.push(word);
    else close();
    if (END.test(raw.replace(/[»"“”]+$/g, ""))) close();
  }
  close();
  const lines = groupRoots(runs.map((r) => trimToLine(r)).filter((l): l is string => l !== null)).slice(0, LIMITS.linesPerField);
  return lines.length >= 2 ? lines : null;
}

/** A line in solved form: one variable equal to what doesn't hold it (x = 2), or several such joined by «or». */
function solvedForm(line: string): { variable: string; values: CasNode[] } | null {
  const parsed = parseLine(line);
  if (!parsed.ok || parsed.line.lead) return null;
  const node = parsed.line.node;
  const parts = node.t === "logic" && node.ops.every((op) => op === "or") ? node.xs : [node];
  let variable: string | null = null;
  const values: CasNode[] = [];
  for (const p of parts) {
    if (p.t !== "rel" || p.xs.length !== 2 || p.ops[0] !== "=" || p.xs[0].t !== "sym" || p.xs[0].primes) return null;
    const name = p.xs[0].name;
    if ((variable !== null && name !== variable) || freeNames(p.xs[1]).has(name)) return null;
    variable = name;
    values.push(p.xs[1]);
  }
  return variable === null ? null : { variable, values };
}

/** Lines in solved form for the same variable, one after the other, as one solution set: x = 2, x = 3 → x = 2 or x = 3. */
function groupRoots(lines: readonly string[]): string[] {
  const out: string[] = [];
  let group: { variable: string; lines: string[] } | null = null;
  const flush = () => {
    if (group) out.push(group.lines.join(" or "));
    group = null;
  };
  for (const line of lines) {
    const solved = solvedForm(line);
    const g = group as { variable: string; lines: string[] } | null;
    if (solved && g && g.variable === solved.variable) {
      g.lines.push(line);
      continue;
    }
    flush();
    if (solved) group = { variable: solved.variable, lines: [line] };
    else out.push(line);
  }
  flush();
  return out;
}

/** An equation that isn't in solved form: what a solved line below it solves. */
function equationOf(line: string): { lhs: CasNode; rhs: CasNode } | null {
  if (solvedForm(line)) return null;
  const parsed = parseLine(line);
  if (!parsed.ok || parsed.line.lead) return null;
  const n = parsed.line.node;
  return n.t === "rel" && n.xs.length === 2 && n.ops[0] === "=" ? { lhs: n.xs[0], rhs: n.xs[1] } : null;
}

/** Whether every value is a root of the equation, proved by the CAS (null: the CAS couldn't tell). */
async function allRoots(equation: { lhs: CasNode; rhs: CasNode }, variable: string, values: readonly CasNode[], cas: Cas): Promise<boolean | null> {
  const lhs = toCas(equation.lhs);
  const rhs = toCas(equation.rhs);
  const x = toCas({ t: "sym", name: variable, primes: 0 } as CasNode);
  if (!lhs.ok || !rhs.ok || !x.ok) return null;
  for (const v of values) {
    const value = toCas(v);
    if (!value.ok) return null;
    const res = await cas(giac`simplify(subst((${lhs.text})-(${rhs.text}),${x.text}=${value.text}))`);
    if (!res.ok) return null;
    if (res.output.trim() !== "0") return false;
  }
  return true;
}

/**
 * Whether code may call line i of the student's lines wrong: a solved line is wrong only when a value isn't a root of
 * the equation above it (an incomplete set of roots is not wrong), and an equation after a solved line is a new task.
 */
async function plainlyWrong(sources: readonly (string | null)[], i: number, cas: Cas): Promise<boolean> {
  const line = sources[i];
  const before = sources.slice(0, i).filter((s): s is string => s !== null);
  if (!line || !before.length) return false;
  const solved = solvedForm(line);
  if (solved) {
    const equation = [...before].reverse().map(equationOf).find(Boolean);
    if (!equation) return false;
    return (await allRoots(equation, solved.variable, solved.values, cas)) === false;
  }
  return !(equationOf(line) && solvedForm(before.at(-1)!));
}

/** The longest stretch of a run that reads as one line with an equation in it (a word or two of prose dropped). */
function trimToLine(run: readonly string[]): string | null {
  for (let drop = 0; drop <= Math.min(2, run.length - 1); drop++) {
    for (let start = 0; start <= drop; start++) {
      const words = run.slice(start, run.length - (drop - start));
      const line = words.join(" ");
      if (!/[^<>!]=[^=]/.test(line) || line.length > LIMITS.expression) continue;
      const [left, ...rest] = line.split("=");
      if (!left.trim() || !rest.join("=").trim()) continue;
      const read = readSheetLine(line);
      if (read.source !== null) return read.source;
    }
  }
  return null;
}

export type MessageWork = {
  state: BoardState;
  secrets: BoardSecrets;
  /** The step as sent and stored: no sentence (the tutor speaks), its own id. */
  step: BoardStep & { id: string };
  /** What the tutor is told, after «[Tavla nå]». */
  note: string;
};

/** The field the lines go in: e, or the first of e2, e3, … not on the board. */
const fieldFor = (state: BoardState) => ["e", ...Array.from({ length: 8 }, (_, i) => `e${i + 2}`)].find((id) => !state.fields.some((f) => f.id === id));

/**
 * The step that puts the student's lines from a message on the board, checked with the CAS, or null when there are
 * none (or the board can't take them: then the tutor does it, as before).
 */
export async function messageWorkStep(state: BoardState, secrets: BoardSecrets, text: string, cas: Cas): Promise<MessageWork | null> {
  const lines = workInMessage(text);
  const id = fieldFor(state);
  if (!lines || !id) return null;
  const parsed = parseStep({ si: "Elevens linjer.", gjør: [{ type: "elevarbeid", id, linjer: lines, kilde: "tekst" }] });
  if (!parsed.ok) return null;
  const outcome = await executeStep(state, secrets, parsed.step, cas, { earlier: [], n: 1 });
  if (!outcome.ok) return null;
  const fair = await withoutDoubtfulVerdicts(state, outcome.state, outcome.part.ops, id, cas);
  if (!fair) return null;
  const step = { ...outcome.part, ops: fair.ops, id: randomUUID(), si: "", colours: [] };
  return {
    state: fair.state,
    secrets: outcome.secrets,
    step,
    note: `[Koden] Elevens linjer fra meldingen står alt på tavla som ${id} (elevarbeid, sjekket som over). Skriv dem ikke av på nytt; bygg videre på dem.`,
  };
}

/**
 * The board after code's step with each «holder ikke» code can't stand behind made «uavklart», code's ring moved to the
 * first line still wrong (or taken away), and the step's operations made again from it. Null if it can't be drawn.
 */
async function withoutDoubtfulVerdicts(
  before: BoardState,
  after: BoardState,
  ops: readonly BoardOp[],
  id: string,
  cas: Cas
): Promise<{ state: BoardState; ops: BoardOp[] } | null> {
  const field = after.fields.find((f) => f.id === id);
  if (!field || !isLineField(field)) return null;
  const sources = field.lines.map((l) => l.source);
  const doubtful: number[] = [];
  for (const [i, l] of field.lines.entries()) if (l.check === "feil" && !(await plainlyWrong(sources, i, cas))) doubtful.push(i);
  if (!doubtful.length) return { state: after, ops: [...ops] };
  const state: BoardState = structuredClone(after);
  const lines = (state.fields.find((f) => f.id === id) as typeof field).lines;
  for (const i of doubtful) lines[i].check = "uavklart";
  const ring = `kode-${id}`;
  const wrong = lines.findIndex((l) => l.check === "feil");
  state.marks = state.marks.filter((m) => m.id !== ring);
  if (wrong >= 0) state.marks.push({ kind: "ring", id: ring, target: `${id}.${wrong + 1}`, byCode: true });
  const start = boardView(before);
  const view = boardView(state);
  if (!boardViewSchema.safeParse(view).success) return null;
  // The same entrances as the executor gave, for what is still there.
  const enter = new Map(ops.flatMap((op) => (op.op === "felt" ? [[op.field.id, op.enter]] : op.op === "merke" ? [[op.mark.id, op.enter]] : [])));
  const made: BoardOp[] = diffViews(start, view).map((op) => {
    const e = op.op === "felt" ? enter.get(op.field.id) : op.op === "merke" ? enter.get(op.mark.id) : undefined;
    return e && (op.op === "felt" || op.op === "merke") ? { ...op, enter: e } : op;
  });
  if (JSON.stringify(applyOps(start, made)) !== JSON.stringify(view)) return null;
  return { state, ops: made };
}
