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
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../cas";
import { LIMITS, parseStep } from "../lang";
import { normaliseLine, readSheetLine } from "../sheet";
import type { BoardStep } from "../stream";
import { executeStep } from "./executor";
import type { BoardSecrets, BoardState } from "./state";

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
  const lines = runs
    .map((r) => trimToLine(r))
    .filter((l): l is string => l !== null)
    .slice(0, LIMITS.linesPerField);
  return lines.length >= 2 ? lines : null;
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
  const step = { ...outcome.part, id: randomUUID(), si: "", colours: [] };
  return {
    state: outcome.state,
    secrets: outcome.secrets,
    step,
    note: `[Koden] Elevens linjer fra meldingen står alt på tavla som ${id} (elevarbeid, sjekket som over). Skriv dem ikke av på nytt; bygg videre på dem.`,
  };
}
