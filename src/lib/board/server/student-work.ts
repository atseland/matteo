/**
 * The student's sheet on the board v2 (TAVLE_V2=1): the lines read from a photo of the student's work stand on the
 * board as an `elevarbeid` field, checked by code, and the student approves them before the tutor explains anything.
 *
 * - Code builds the field from the reading (no model round): each line is addressed, a line that can't be read stays
 *   as a line the student can fix, and every line after the first is checked against the one before it with the CAS
 *   (f'(x) = … against f when f is given). Code rings the first line that doesn't hold, in the focus colour.
 * - The student corrects, adds or removes lines; code checks the lines again after every change (`previewReading`,
 *   which stores nothing), and the board shows the corrected lines.
 * - «Ja, det stemmer» confirms the lines (`confirmReading`): one step written with the student's message, and the tutor
 *   reads the lines, what code found, and whether the student changed the reading (`describeReading`).
 *
 * A right last line after a step that doesn't hold is flagged as a suspicious reading: the reader may have filled in.
 */
import { randomUUID } from "node:crypto";
import type { Cas } from "../cas";
import { checkStep, definitions, type StepCheck } from "../check";
import { boardViewSchema, type FieldView, type MarkView } from "../content";
import type { Role } from "../roles";
import { applyOps, diffViews, type BoardStep } from "../stream";
import { addressLine, lineId } from "../terms";
import { candidateErrors, type CandidateError, type MisconceptionLookup } from "./candidates";
import { boardView, fieldView, rolesOf, type BoardSecrets, type BoardState, type FieldState, type LineState } from "./state";

/** The field the reading of a photo stands in. A new photo replaces it. */
export const READING_FIELD = "ark";
/** At most this many lines, of at most this many characters (the input allows the same). */
export const MAX_READING_LINES = 16;
export const MAX_READING_LINE = 200;

/** What a line that can't be read shows on the board until the student writes it again. */
const UNREADABLE_TEX = "\\text{(jeg klarte ikke å lese denne linja)}";

/** The ring code puts round the first line that doesn't hold. */
const ringId = (field: string) => `kode-${field}`;

type ReadingField = Extract<FieldState, { kind: "elevarbeid" }>;

/** What a student or a reader may write, as the board reads it: Giac's ASCII for what a keyboard or phone offers. */
export function normaliseLine(raw: string): string {
  return raw
    .replace(/[′’ʹ`´]/g, "'")
    .replace(/″/g, "''")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/[⋅∙•]/g, "*")
    .replace(/\s+/g, " ")
    .trim();
}

export type CheckedLines = {
  lines: LineState[];
  /** The CAS's check of each line against the one before it (null: the first line, or a line that can't be read). */
  checks: (StepCheck | null)[];
  /** The index of the first line that doesn't hold, or -1. */
  firstWrong: number;
  /** The last line holds against the first, but a step before it doesn't: the reading may have filled something in. */
  suspicious: boolean;
};

/**
 * The student's lines as the board keeps them, each checked against the line before it that could be read. A line
 * that can't be read is kept (the student can fix it) and checked by nothing.
 */
export async function checkStudentLines(field: string, raw: readonly string[], cas: Cas, roles: readonly Role[]): Promise<CheckedLines> {
  const names = new Set(roles.map((r) => r.family));
  const lines: LineState[] = raw.map((text, i) => {
    const source = normaliseLine(text);
    const addressed = source ? addressLine(lineId(field, i + 1), source, { roles }) : null;
    if (!addressed?.ok) return { source: null, tex: UNREADABLE_TEX, raw: text.trim(), role: "elev", check: null, dels: [] };
    return { source, role: "elev", check: null, dels: [] };
  });
  const sources = lines.map((l) => l.source);
  const before = (i: number) => sources.slice(0, i).filter((s): s is string => s !== null);
  const checks = await Promise.all(
    lines.map(async (l, i): Promise<StepCheck | null> => {
      const earlier = before(i);
      if (l.source === null || !earlier.length) return null;
      return checkStep(earlier.at(-1)!, l.source, cas, { defs: definitions(earlier, names), names, roles });
    })
  );
  let firstWrong = -1;
  for (const [i, c] of checks.entries()) {
    if (!c) continue;
    lines[i].check = c.status;
    if (c.domain) lines[i].domain = c.domain;
    if (c.status === "feil" && firstWrong < 0) firstWrong = i;
  }

  // A right end after a broken step: the last line checked against the first (f'(x) = … against f).
  let suspicious = false;
  const readable = sources.flatMap((s, i) => (s === null ? [] : [i]));
  const last = readable.at(-1);
  if (firstWrong >= 0 && last !== undefined && last > firstWrong && readable.length >= 3) {
    const earlier = before(last);
    const end = await checkStep(sources[readable[0]]!, sources[last]!, cas, { defs: definitions(earlier, names), names, roles });
    suspicious = end.status === "ok";
  }
  return { lines, checks, firstWrong, suspicious };
}

/** The board with the reading's field in place of the one it had (and the marks on it gone), ringed by code. */
function withReading(state: BoardState, id: string, checked: CheckedLines, confirmed: boolean): BoardState {
  const next = structuredClone(state);
  const within = (path: string) => path === id || path.startsWith(`${id}.`);
  next.marks = next.marks.filter((m) => (m.kind === "pil" ? !within(m.from) && !within(m.to) : !within(m.target)));
  const field: ReadingField = { kind: "elevarbeid", id, column: "venstre", lines: checked.lines, source: "bilde", confirmed };
  const at = next.fields.findIndex((f) => f.id === id);
  if (at >= 0) next.fields[at] = field;
  else next.fields.push(field);
  if (checked.firstWrong >= 0) next.marks.push({ kind: "ring", id: ringId(id), target: lineId(id, checked.firstWrong + 1), byCode: true });
  next.version = state.version + 1;
  return next;
}

/** A code step that turns `before` into `after`, or null when the result wouldn't draw. */
function codeStep(before: BoardState, after: BoardState, si: string): BoardStep | null {
  const from = boardView(before);
  const to = boardView(after);
  if (!boardViewSchema.safeParse(to).success) return null;
  const ops = diffViews(from, to);
  if (JSON.stringify(applyOps(from, ops)) !== JSON.stringify(to)) return null;
  return { id: randomUUID(), version: after.version, n: 1, si, colours: [], ops };
}

/** The reading of a photo, on the board for the student to approve. */
export type ReadingStep = { state: BoardState; secrets: BoardSecrets; step: BoardStep; checked: CheckedLines };

/** The sentence the reading's step comes with: the chat says it as the sheet appears. */
export const READING_SENTENCE = "Slik leste jeg arket ditt. Stemmer avlesningen?";

/**
 * Puts the lines read from a photo on the board, unconfirmed. A new photo is new work: the board starts afresh (the
 * earlier steps stay in the history), so roles from an earlier explanation don't colour the new sheet, and no earlier
 * gap stays open. Null when there is nothing to show.
 */
export async function readingStep(state: BoardState, raw: readonly string[], cas: Cas): Promise<ReadingStep | null> {
  const lines = raw.slice(0, MAX_READING_LINES).map((l) => l.slice(0, MAX_READING_LINE)).filter((l) => l.trim());
  if (!lines.length) return null;
  const fresh: BoardState = { ...structuredClone(state), roles: [], fields: [], marks: [] };
  const checked = await checkStudentLines(READING_FIELD, lines, cas, []);
  const next = withReading(fresh, READING_FIELD, checked, false);
  const step = codeStep(state, next, READING_SENTENCE);
  return step ? { state: next, secrets: { gaps: {} }, step, checked } : null;
}

/** The reading the student can still approve: the newest photo's field, while it is unconfirmed. */
export function openReading(state: BoardState, id: string): ReadingField | null {
  const field = state.fields.find((f): f is ReadingField => f.kind === "elevarbeid" && f.id === id);
  return field && field.source === "bilde" && !field.confirmed ? field : null;
}

/** The lines as the student sees them in the inputs: what was read (or a line that couldn't be read, as read). */
export const readingTexts = (field: ReadingField): string[] => field.lines.map((l) => l.source ?? l.raw ?? "");

export type ReadingProblem = { ok: false; status: 400 | 409; message: string };

function linesProblem(lines: readonly string[]): ReadingProblem | null {
  if (!lines.length) return { ok: false, status: 400, message: "Arket må ha minst én linje." };
  if (lines.length > MAX_READING_LINES) return { ok: false, status: 400, message: `Arket kan ha høyst ${MAX_READING_LINES} linjer.` };
  if (lines.some((l) => !l.trim() || l.length > MAX_READING_LINE)) return { ok: false, status: 400, message: "En linje er tom eller for lang." };
  return null;
}

/**
 * The corrected lines checked, without storing anything: the field and the ring as the board would show them. Only for
 * an unconfirmed reading on the student's own board.
 */
export async function previewReading(
  state: BoardState,
  id: string,
  lines: readonly string[],
  cas: Cas
): Promise<{ ok: true; field: FieldView; marks: MarkView[] } | ReadingProblem> {
  if (!openReading(state, id)) return { ok: false, status: 409, message: "Avlesningen er allerede bekreftet." };
  const problem = linesProblem(lines);
  if (problem) return problem;
  const checked = await checkStudentLines(id, lines, cas, rolesOf(state));
  const next = withReading(state, id, checked, false);
  const field = next.fields.find((f) => f.id === id)!;
  return { ok: true, field: fieldView(field, rolesOf(next)), marks: next.marks.filter((m) => m.id === ringId(id)) };
}

export type ConfirmedReading = {
  state: BoardState;
  secrets: BoardSecrets;
  step: BoardStep;
  /** Whether the student changed what was read. */
  changed: boolean;
  /** What the tutor reads with the student's message. */
  block: string;
};

/**
 * The student approves the reading, as corrected: the lines are checked again, the field is marked confirmed, and the
 * tutor's description of the sheet is made. Candidate errors come from the misconceptions in the ontology.
 */
export async function confirmReading(
  state: BoardState,
  secrets: BoardSecrets,
  id: string,
  lines: readonly string[],
  cas: Cas,
  lookup: MisconceptionLookup
): Promise<({ ok: true } & ConfirmedReading) | ReadingProblem> {
  const field = openReading(state, id);
  if (!field) return { ok: false, status: 409, message: "Avlesningen er allerede bekreftet." };
  const problem = linesProblem(lines);
  if (problem) return problem;
  const roles = rolesOf(state);
  const read = readingTexts(field);
  const checked = await checkStudentLines(id, lines, cas, roles);
  const next = withReading(state, id, checked, true);
  const step = codeStep(state, next, "");
  if (!step) return { ok: false, status: 400, message: "Arket kunne ikke vises på tavla. Prøv å skrive linjene enklere." };
  // Light the line code ringed, so the student sees where the tutor will start.
  if (checked.firstWrong >= 0) step.ops.push({ op: "uthev", target: lineId(id, checked.firstWrong + 1) });
  const changed = read.length !== lines.length || read.some((l, i) => normaliseLine(l) !== normaliseLine(lines[i]));
  const candidates = await errorsFor(id, checked, cas, roles, lookup);
  const block = describeReading(id, checked, { read, changed, candidates });
  return { ok: true, state: next, secrets: structuredClone(secrets), step, changed, block };
}

/** Candidate errors for the first line that doesn't hold (none when every line holds). */
async function errorsFor(id: string, checked: CheckedLines, cas: Cas, roles: readonly Role[], lookup: MisconceptionLookup): Promise<CandidateError[]> {
  const i = checked.firstWrong;
  if (i < 0) return [];
  const sources = checked.lines.map((l) => l.source);
  const earlier = sources.slice(0, i).filter((s): s is string => s !== null);
  try {
    return await candidateErrors(earlier, sources[i]!, cas, { roles, lookup });
  } catch (error) {
    // Candidates are hints: without them the tutor still has the check.
    console.error(`[tavla] candidate errors failed for ${id}: ${error instanceof Error ? error.name : "unknown"}`);
    return [];
  }
}

/**
 * The sheet as the tutor reads it with the student's message: the lines with their addresses, what the CAS found,
 * the candidate errors, and whether the student changed the reading. No values from a fasit: only the student's own
 * lines and what code found about them.
 */
export function describeReading(
  id: string,
  checked: CheckedLines,
  { read, changed, candidates }: { read: readonly string[]; changed: boolean; candidates: readonly CandidateError[] }
): string {
  const at = (i: number) => lineId(id, i + 1);
  const shown = (l: LineState) => l.source ?? `(uleselig: ${l.raw ?? ""})`;
  const out = [
    `[Koden: arket eleven tok bilde av står på tavla som feltet ${id}. Eleven har sett avlesningen og bekreftet den${
      changed ? ` etter å ha rettet den (avlest først: ${read.join(" | ")})` : " uten endringer"
    }. Skriv ikke arket av på nytt; pek på linjene med ${at(0)}, ${at(1)} …]`,
    ...checked.lines.map((l, i) => `${at(i)}: ${shown(l)}`),
    "[Koden sjekket hver linje mot linja før med CAS. Det er fasit for hva som holder]",
  ];
  const holds = checked.checks.flatMap((c, i) => (c?.status === "ok" && (checked.firstWrong < 0 || i < checked.firstWrong) ? [at(i)] : []));
  if (holds.length) out.push(`- Disse stegene holder: ${holds.join(", ")}.`);
  if (checked.firstWrong >= 0) {
    const i = checked.firstWrong;
    // Only which line: the CAS's counterexample holds numbers the tutor shouldn't repeat.
    out.push(`- Første linje som ikke holder: ${at(i)} (${checked.lines[i].source}). Koden har ringet den inn.`);
    const after = checked.checks.slice(i + 1).filter((c): c is StepCheck => c !== null);
    if (after.length && after.every((c) => c.status === "ok")) out.push("- Stegene etter den følger riktig av det eleven fikk der.");
  } else if (checked.checks.some((c) => c?.status === "ok") && checked.checks.every((c) => c === null || c.status === "ok")) {
    out.push("- Alle stegene holder.");
  }
  const unclear = checked.checks.flatMap((c, i) => (c?.status === "uavklart" ? [at(i)] : []));
  if (unclear.length) out.push(`- Koden kunne ikke avgjøre ${unclear.join(", ")}. Si ingenting sikkert om de stegene.`);
  const unread = checked.lines.flatMap((l, i) => (l.source === null ? [at(i)] : []));
  if (unread.length) out.push(`- ${unread.join(", ")} kunne ikke leses. Be eleven skrive den på nytt hvis den trengs.`);
  if (checked.suspicious) {
    out.push("- Mistenkelig: siste linje stemmer, men et steg før holder ikke. Kanskje arket er lest feil, eller to feil oppveier hverandre. Spør eleven før du sier noe sikkert.");
  }
  if (candidates.length) {
    out.push(
      `- Mulige feil fra misoppfatningene i pensum (hint til deg, ikke sannheter; si aldri «feil» til eleven): ${candidates
        .map((c) => `${c.label} (${c.id})${c.matches ? `: ${c.matches}` : ""}`)
        .join("; ")}.`
    );
  }
  out.push(
    checked.firstWrong >= 0
      ? "Forklar på tavla: si kort hva som stemmer, og vis det første steget som ikke holder ved siden av regelen, uten å røpe svaret. Gi en luke for det som mangler."
      : "Si kort at stegene holder, og vis hvorfor på tavla, eller spør hva eleven lurer på."
  );
  return out.join("\n");
}
