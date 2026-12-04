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
 * Code never calls a line of the student's wrong here: a line gets ✓ where the CAS proves it follows from the one
 * before, and no verdict otherwise (how the lines of a message hang together is a guess: two tasks, roots written one
 * by one). Pointing out an error is the tutor's, with its own steps the CAS checks: it is told it can write the lines
 * as its own `elevarbeid` under the same id (one task per field), which code checks and rings as any other. Roots
 * written one by one («x = 2 og x = 3») are read as one solution set (`x = 2 or x = 3`), so the set can get its ✓.
 *
 * The tutor is told the truth, though: where the reading is plain (one equation in its own sentence, a value derived
 * from the line before: f′(x) = …, f′(2) = …, «= …») and the CAS refutes the line, «[Tavla nå]» says it doesn't hold.
 * A guess (roots, several equations in one sentence, an equation to solve) stays undecided for the tutor too.
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../cas";
import { definitions } from "../check";
import { boardViewSchema } from "../content";
import { freeNames, parseLine, type CasNode } from "../expr";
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
  return readWork(text)?.map((w) => w.line) ?? null;
}

/**
 * A line of the student's work, whether reading it was a guess (cut from a sentence, or roots joined), and the part of
 * the message it stands in: «Oppgave n», «a)» and a blank line begin a new part, and no part shares another's lines.
 */
type WorkLine = { line: string; guessed: boolean; part: number };

/** A word that labels an exercise («Oppgave», followed by its number) or a part of one («a)», «(b)»). */
const EXERCISE_WORD = /^(del)?oppgave$/i;
const EXERCISE_NUMBER = /^\d+[a-z]?[.:)]?$/i;
const PART_LABEL = /^\(?[a-h]\)[.:]?$/i;

function readWork(text: string): WorkLine[] | null {
  if (!OWN_WORK.test(text)) return null;
  const runs: { words: string[]; guessed: boolean; part: number }[] = [];
  let run: string[] = [];
  let part = 0;
  const close = () => {
    if (run.length) {
      const pieces = oneEquationEach(run);
      runs.push(...pieces.map((words) => ({ words, guessed: pieces.length > 1, part })));
    }
    run = [];
  };
  const nextPart = () => {
    close();
    part++;
  };
  // Each line of the message on its own: a line break always ends a line of maths, and a blank line a part.
  let numbered = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) nextPart();
    for (const raw of normalise(line).split(" ")) {
      // «Oppgave 2», «a)»: a new exercise or part, never maths.
      if (numbered && EXERCISE_NUMBER.test(raw)) {
        numbered = false;
        continue;
      }
      numbered = EXERCISE_WORD.test(raw.replace(END, ""));
      if (numbered || PART_LABEL.test(raw)) {
        nextPart();
        continue;
      }
      const word = raw.replace(/^[«"“”]+|[»"“”]+$/g, "").replace(END, "").replace(/[»"“”]+$/g, "");
      if (word && isMaths(word)) run.push(word);
      else close();
      if (END.test(raw.replace(/[»"“”]+$/g, ""))) close();
    }
    close();
  }
  const read = runs.flatMap((r) => {
    const line = trimToLine(r.words);
    return line === null ? [] : [{ line, guessed: r.guessed, part: r.part }];
  });
  const lines = groupRoots(read).slice(0, LIMITS.linesPerField);
  return lines.length >= 2 ? lines : null;
}

/**
 * A run of maths words cut so each piece holds one «=»: «x^2=9 x=3» is two equations, never x² = 9x = 3. A cut falls
 * before the word that has the next «=» in it, or before the one word ahead of a lone «=» (its left side).
 */
function oneEquationEach(run: readonly string[]): string[][] {
  const eqs = run.flatMap((w, i) => (/(^|[^<>!=])=(?!=)/.test(w) ? [i] : []));
  if (eqs.length < 2) return [[...run]];
  const pieces: string[][] = [];
  let start = 0;
  for (const i of eqs.slice(1)) {
    const cut = /^=/.test(run[i]) ? i - 1 : i;
    if (cut > start) {
      pieces.push(run.slice(start, cut));
      start = cut;
    }
  }
  pieces.push(run.slice(start));
  return pieces;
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
function groupRoots(lines: readonly WorkLine[]): WorkLine[] {
  const out: WorkLine[] = [];
  let group: { variable: string; lines: WorkLine[] } | null = null;
  const flush = () => {
    const g = group as { variable: string; lines: WorkLine[] } | null;
    if (g) out.push({ line: g.lines.map((l) => l.line).join(" or "), guessed: g.lines.length > 1 || g.lines.some((l) => l.guessed), part: g.lines[0].part });
    group = null;
  };
  for (const w of lines) {
    const solved = solvedForm(w.line);
    const g = group as { variable: string; lines: WorkLine[] } | null;
    if (solved && g && g.variable === solved.variable && g.lines[0].part === w.part) {
      g.lines.push(w);
      continue;
    }
    flush();
    if (solved) group = { variable: solved.variable, lines: [w] };
    else out.push(w);
  }
  flush();
  return out;
}

/** Whether a line derives a value from the line before (f′(x) = …, f′(2) = …, «= …»), not an equation to solve. */
function isDerivation(line: string): boolean {
  const parsed = parseLine(line);
  if (!parsed.ok) return false;
  if (parsed.line.lead) return parsed.line.lead === "=";
  const n = parsed.line.node;
  if (n.t !== "rel" || n.xs.length !== 2 || !n.ops.every((op) => op === "=")) return false;
  const lhs = n.xs[0];
  return (lhs.t === "call" && /^[a-zA-Z]$/.test(lhs.name)) || lhs.t === "prime";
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

/** The fields the lines go in: e, or the first of e2, e3, … not on the board; null when there are not `k` free. */
function fieldsFor(state: BoardState, k: number): string[] | null {
  const free = ["e", ...Array.from({ length: 8 }, (_, i) => `e${i + 2}`)].filter((id) => !state.fields.some((f) => f.id === id));
  return free.length >= k ? free.slice(0, k) : null;
}

/**
 * The lines split into exercises, so each line is checked against its own exercise's definitions only: a part of the
 * message the student labelled («Oppgave 2», «b)») or set apart with a blank line is one, and a line that defines a
 * function the exercise has already defined (f(x) = x² … f(x) = x³) begins a new one. That last is a guess: a new
 * exercise, or a wrong rewrite of the same function.
 */
function exercises(work: readonly WorkLine[]): WorkLine[][] {
  const out: WorkLine[][] = [[]];
  for (const w of work) {
    const current = out.at(-1)!;
    const defined = definitions(current.map((c) => c.line));
    const otherPart = current.length > 0 && current[0].part !== w.part;
    if (otherPart || (current.length && [...definitions([w.line]).keys()].some((name) => defined.has(name)))) out.push([w]);
    else current.push(w);
  }
  return out;
}

/**
 * The step that puts the student's lines from a message on the board, checked with the CAS, or null when there are
 * none (or the board can't take them: then the tutor does it, as before).
 */
export async function messageWorkStep(state: BoardState, secrets: BoardSecrets, text: string, cas: Cas): Promise<MessageWork | null> {
  const work = readWork(text);
  if (!work) return null;
  const groups = exercises(work);
  const ids = fieldsFor(state, groups.length);
  if (!ids) return null;
  const gjør = groups.map((g, i) => ({ type: "elevarbeid", id: ids[i], linjer: g.map((w) => w.line), kilde: "tekst" }));
  const parsed = parseStep({ si: "Elevens linjer.", gjør });
  if (!parsed.ok) return null;
  const outcome = await executeStep(state, secrets, parsed.step, cas, { earlier: [], n: 1 });
  if (!outcome.ok) return null;
  // Split into exercises, the grouping is a guess: the tutor is told no line is refuted.
  const plain = new Map(groups.map((g, i) => [ids[i], g.map((w) => groups.length === 1 && !w.guessed && isDerivation(w.line))]));
  const fair = withoutWrongVerdicts(state, outcome.state, outcome.part.ops, plain);
  if (!fair) return null;
  const id = ids.length === 1 ? ids[0] : `${ids.slice(0, -1).join(", ")} og ${ids.at(-1)}`;
  const step = { ...outcome.part, ops: fair.ops, id: randomUUID(), si: "", colours: [] };
  return {
    state: fair.state,
    secrets: outcome.secrets,
    step,
    note: [
      `[Koden] Elevens linjer fra meldingen står alt på tavla som ${id} (elevarbeid${ids.length > 1 ? ", én oppgave per felt" : ""}). Eleven ser ✓ der CAS viser at en linje følger av linja før, og ellers ingen dom. Der [Tavla nå] sier «holder ikke», har CAS vist det: vis det med mangler, ring, lapp eller pil.`,
      `Skal koden ringe inn den første linja som ikke holder, skriv linjene som elevarbeid med id ${ids.length > 1 ? "feltets id" : id} (de samme linjene); det erstatter feltet. Ellers bygg videre på dem uten å skrive dem av.`,
    ].join(" "),
  };
}

/**
 * The board after code's step with every «holder ikke» made «uavklart» and code's ring taken away, and the step's
 * operations made again from it. A line read plainly (`plain`, by field id and index) keeps the CAS's verdict for the
 * tutor (`refuted`), never shown. Null if it can't be drawn.
 */
function withoutWrongVerdicts(
  before: BoardState,
  after: BoardState,
  ops: readonly BoardOp[],
  plain: ReadonlyMap<string, readonly boolean[]>
): { state: BoardState; ops: BoardOp[] } | null {
  const fields = [...plain.keys()].map((id) => after.fields.find((f) => f.id === id));
  if (fields.some((f) => !f || !isLineField(f))) return null;
  if (!fields.some((f) => f && isLineField(f) && f.lines.some((l) => l.check === "feil"))) return { state: after, ops: [...ops] };
  const state: BoardState = structuredClone(after);
  for (const [id, flags] of plain) {
    const field = state.fields.find((f) => f.id === id);
    if (!field || !isLineField(field)) return null;
    for (const [i, l] of field.lines.entries()) {
      if (l.check !== "feil") continue;
      l.check = "uavklart";
      if (flags[i]) l.refuted = true;
    }
  }
  state.marks = state.marks.filter((m) => ![...plain.keys()].some((id) => m.id === `kode-${id}`));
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
