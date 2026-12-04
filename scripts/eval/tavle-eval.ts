/**
 * The board eval (evals/tutor-tavle.yaml): the cases, what code can decide about an answer, and the report. Pure
 * functions only; the runner (tutor-tavle.ts) does the model calls, the CAS and the files.
 *
 * Each case is a student message and what code expects of the answer (Trove-style: an outcome code can check, such as
 * «the gap's fasit is x^2*e^x» or «code rings line 2 of the student's work»), plus `good`, what a good answer does,
 * for the pedagogical judge.
 */
import { parse } from "yaml";
import { z } from "zod";
import { FIELD_TYPES, GRAPH_TYPES, MARK_TYPES, parseStep, TIME_TYPES, type Step } from "../../src/lib/board/lang";
import { LineReader, type ReadItem } from "../../src/lib/board/server/reader";
import type { FailureCode } from "./routes";

/** Every action type of the board language, for `handlinger`. */
const ACTIONS: readonly string[] = [...FIELD_TYPES, ...GRAPH_TYPES, ...MARK_TYPES, ...TIME_TYPES, "roller"];
const actionType = z.string().refine((t) => ACTIONS.includes(t), { error: (i) => `ukjent handling «${String(i.input)}»` });
const fieldType = z.string().refine((t) => (FIELD_TYPES as readonly string[]).includes(t), { error: (i) => `ukjent felt «${String(i.input)}»` });

export const Expectation = z.strictObject({
  /** The answer uses the board (false: a chat-only answer, e.g. a thank-you). */
  tavle: z.boolean().default(true),
  /** At least one of these fields is drawn (a graph or table where one helps). */
  felt: z.array(fieldType).min(1).optional(),
  /** At least one of these actions is used. */
  handlinger: z.array(actionType).min(1).optional(),
  /** A gap's fasit equals this, or one of these (checked with the CAS). */
  luke_fasit: z.union([z.string().min(1).transform((f) => [f]), z.array(z.string().min(1)).min(1)]).optional(),
  /** Code rings this line (1-based) of the student's work: the first that doesn't hold. */
  ring_elevlinje: z.number().int().min(1).optional(),
});
export type Expectation = z.infer<typeof Expectation>;

export const TavleCase = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** The design example it comes from (tavla-v2 §2.2, E1–E8), or a name. */
  eksempel: z.string(),
  /** A maths answer: it should have a board. */
  faglig: z.boolean().default(true),
  student: z.string().min(1),
  history: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string() })).default([]),
  forventer: Expectation.default({ tavle: true }),
  good: z.string().min(1),
  /**
   * After the answer, the student answers every open gap right (with the fasit) and presses «Prøv en lignende»: the
   * tutor's closing turn, code's offer, the time to the new board and the tutor's turn on the new task are measured.
   */
  øving: z.boolean().default(false),
});
export type TavleCase = z.infer<typeof TavleCase>;

/** The cases in an eval file; ids must be unique. Throws with the case and field that is wrong. */
export function parseCases(text: string): TavleCase[] {
  const file = z.strictObject({ cases: z.array(z.unknown()).min(1) }).parse(parse(text));
  const cases = file.cases.map((c, i) => {
    const res = TavleCase.safeParse(c);
    if (!res.success) {
      const id = (c as { id?: unknown })?.id ?? `#${i + 1}`;
      throw new Error(`case ${String(id)}: ${res.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
    }
    return res.data;
  });
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`case ${c.id} appears twice`);
    ids.add(c.id);
  }
  return cases;
}

// --- one answer --------------------------------------------------------------------------------------------------

/**
 * A step the model wrote, as parsed: what the report counts. `accepted`: the extension committed it (stored and shown);
 * `ops`: how many board operations it emitted (0 for a refused step, or one that changed nothing on the board).
 */
export type StepRecord = { overskrift?: string; si: string; gjør: { type: string; [k: string]: unknown }[]; valg?: string[]; accepted: boolean; ops: number };

/** A step that reached the board: committed, and it changed what the board shows. */
export const onBoard = (s: StepRecord) => s.accepted && s.ops > 0;

/**
 * The steps the model wrote, parsed from its raw text, and whether each was committed: accepted when the extension
 * committed it (`shown`, in order), with the number of board operations it emitted (`ops`, one entry per shown step).
 */
export function stepsOf(raw: readonly string[], shown: readonly Step[], ops: readonly number[]): StepRecord[] {
  const items: ReadItem[] = [];
  for (const message of raw) {
    const reader = new LineReader((item) => items.push(item));
    reader.feed(message);
    reader.end();
  }
  const committed = shown.map((s) => JSON.stringify(s));
  const seen = new Set<string>();
  const out: StepRecord[] = [];
  for (const item of items) {
    if (item.kind !== "step") continue;
    const parsed = parseStep(item.value);
    if (!parsed.ok) {
      const v = item.value as { si?: unknown; gjør?: unknown };
      out.push({ si: String(v?.si ?? ""), gjør: Array.isArray(v?.gjør) ? (v.gjør as StepRecord["gjør"]) : [], accepted: false, ops: 0 });
      continue;
    }
    const key = JSON.stringify(parsed.step);
    if (seen.has(key)) continue;
    seen.add(key);
    const at = committed.indexOf(key);
    out.push(stepRecord(parsed.step, at, ops));
  }
  // A committed step the raw text doesn't show as written (it can't happen; counted all the same).
  for (const [at, step] of shown.entries()) if (!seen.has(committed[at])) out.push(stepRecord(step, at, ops));
  return out;
}

function stepRecord(s: Step, at: number, ops: readonly number[]): StepRecord {
  return {
    ...(s.overskrift ? { overskrift: s.overskrift } : {}),
    si: s.si,
    gjør: s.gjør as StepRecord["gjør"],
    ...(s.valg ? { valg: s.valg } : {}),
    accepted: at >= 0,
    ops: at >= 0 ? (ops[at] ?? 0) : 0,
  };
}

/** One answer of one configuration to one case, as the runner records it. */
export type RunRecord = {
  /** The run's own id: the judge's verdict names it, and the report joins on it. */
  id: string;
  case: string;
  config: string;
  /** What the chat showed: the opening sentence and each step's sentence. */
  chat: string[];
  steps: StepRecord[];
  /** The model's raw text, message by message (correction rounds are new messages). */
  raw: string[];
  refused: string[];
  reasons: string[];
  corrections: number;
  /** The tutor's tool calls (cas, fagstoff, …): when each ended, from the answer's start, and how long it ran. */
  toolCalls: { name: string; at: number; ms: number; isError: boolean }[];
  /** Teacher's step lines (utregning, role steg) and how many CAS confirmed (✓). */
  teacherLines: { total: number; ok: number };
  /** Field kinds and action types that reached the board. */
  fields: string[];
  /** Gap fasits set in this answer (Giac). */
  gapFasits: string[];
  /** Lines of the student's work code ringed or marked with its empty box (1-based). */
  codeRings: number[];
  /** «[Tavla nå]» after the answer. */
  board: string;
  /**
   * Milliseconds from the answer's start (as the route's clock, src/lib/ai/answer-clock.ts): retrieval is the search's
   * whole time; embed and db its parts; modelRequest when the first model request was sent.
   */
  ms: {
    retrieval: number;
    embed?: number;
    db?: number;
    modelRequest?: number;
    firstToken?: number;
    firstText?: number;
    /** When the model had written the first step's line; firstStep is when code had checked and stored it. */
    firstStepLine?: number;
    /** The first board content: code's step with the student's lines, or the first step (or the first part of one). */
    firstStep?: number;
    /** When the model's first step was shown whole (older runs: as firstStep). */
    firstFullStep?: number;
    /** When code's step with the student's lines from the message was stored and shown. */
    codeStep?: number;
    done: number;
  };
  /** How the search went: full (with the embedding), lexical (the embedding came too late), skipped, failed. */
  search?: { mode: string; embedding?: string };
  usage: { input: number; output: number; cacheRead: number; reasoning: number; turns: number };
  /** systemChars: the system prompt with the board's section; turnChars: what is added to the student's message. */
  prompt: { systemChars: number; toolsChars: number; tools: number; turnChars?: number };
  /** Expectation checks code could decide: name → passed. */
  checks: Record<string, boolean>;
  /** A fixed code only (routes.ts): a provider's error text is never stored. */
  failure?: FailureCode;
  /** A case with `øving`: the turns after the answer (see PracticeRecord). */
  practice?: PracticeRecord;
};

/** One tutor turn after the first answer: what the chat said, the steps, and its times (ms from the turn's start). */
export type FollowUpTurn = { chat: string[]; steps: StepRecord[]; refused: string[]; ms: { firstText?: number; done: number } };

/**
 * The practice flow after a case's answer: the student answers the open gaps right, the tutor closes the task (one
 * short sentence, no steps, no buttons), code offers a task like it (making and checking it then: `msToOffer`), the
 * student presses «Prøv en lignende», code puts that task on the board (`msToBoard`), and the tutor says a sentence or
 * two about it (no steps, no solving).
 */
export type PracticeRecord = {
  /** How many gaps the student answered right; `closed`: the last open gap closed the task. */
  gapsAnswered: number;
  closed: boolean;
  closing?: FollowUpTurn;
  /** The template code found on the board, or null (no offer). */
  offer: string | null;
  /** The new task as the board shows it, or why code couldn't make one. */
  task?: string;
  refusal?: string;
  /** From the closing answer's end until the offer and its tasks were made (code and the CAS, no model). */
  msToOffer?: number;
  /** From the press until the new board was ready (the task kept with the offer, committed: no CAS, no model). */
  msToBoard?: number;
  /** The tutor's turn on the new task, and whether its chat gave the gap's answer away (the CAS's leak check). */
  after?: FollowUpTurn & { leaks: boolean };
};

/** The checks of the practice flow: what code can decide about each turn. */
export function practiceChecks(p: PracticeRecord): Record<string, boolean> {
  const quiet = (t?: FollowUpTurn) => Boolean(t) && !t!.steps.some((s) => s.accepted) && !t!.steps.some((s) => s.valg);
  return {
    øving_lukket: p.closed,
    øving_avslutning: quiet(p.closing) && (p.closing?.chat.length ?? 0) <= 2,
    øving_tilbud: p.offer !== null,
    øving_ny_tavle: Boolean(p.task),
    øving_etter: quiet(p.after) && p.after?.leaks === false,
  };
}

/**
 * The newest run per configuration and case (the last in the file), failed or not: the judge and the report both use
 * this, so a newer failure is never replaced by an older success.
 */
export function latestRuns<T extends Pick<RunRecord, "case" | "config">>(all: readonly T[]): T[] {
  return [...new Map(all.map((r) => [`${r.config}|${r.case}`, r])).values()];
}

/** Inline maths `$…$` and display maths `$$…$$` in a chat sentence. */
const DISPLAY = /\$\$[\s\S]+?\$\$/g;
const INLINE = /\$[^$\n]+\$/g;

/**
 * Maths in the chat that belongs on the board: display maths, or inline maths that states a relation or a whole
 * expression (longer than a short term such as $u'$ or $2x$). Names a term the board shows is fine.
 */
export function boardMathInChat(sentence: string): string[] {
  const out: string[] = [];
  for (const m of sentence.match(DISPLAY) ?? []) out.push(m);
  const rest = sentence.replace(DISPLAY, " ");
  for (const m of rest.match(INLINE) ?? []) {
    const body = m.slice(1, -1).replace(/\\[a-zA-Z]+/g, "x").replace(/[{}\s]/g, "");
    if (/[=<>]|\\(?:le|ge|neq|Rightarrow|iff|d?frac|sqrt|lim|int|sum)(?![a-zA-Z])/.test(m) || body.length > 14) out.push(m);
  }
  return out;
}

/** CAS syntax the student should never see: `*`, `^` or `sqrt(` outside maths. */
export function casSyntaxInChat(sentence: string): boolean {
  const prose = sentence.replace(DISPLAY, " ").replace(INLINE, " ");
  return /\w\s*\*\s*\w|\w\^|\bsqrt\(|\bexp\(/.test(prose);
}

const words = (s: string) => s.replace(DISPLAY, " M ").replace(INLINE, " M ").split(/\s+/).filter(Boolean).length;

export type ChatStats = {
  sentences: number;
  words: number;
  maxWords: number;
  /** Sentences over 20 words (the opening over 12). */
  long: number;
  boardMath: number;
  casSyntax: number;
  /** «**Din tur:**» and other bold headings, which v2 has no use for. */
  headings: number;
};

export function chatStats(chat: readonly string[]): ChatStats {
  const counts = chat.map(words);
  return {
    sentences: chat.length,
    words: counts.reduce((a, b) => a + b, 0),
    maxWords: Math.max(0, ...counts),
    long: counts.filter((n, i) => n > (i === 0 ? 12 : 20)).length,
    boardMath: chat.reduce((n, s) => n + boardMathInChat(s).length, 0),
    casSyntax: chat.filter(casSyntaxInChat).length,
    headings: chat.filter((s) => /\*\*[^*]{1,30}:\*\*|din tur/i.test(s)).length,
  };
}

/** The checks code can decide for an answer; `gapEquals` compares two Giac expressions with the CAS. */
export async function decideChecks(
  c: TavleCase,
  r: Pick<RunRecord, "steps" | "fields" | "gapFasits" | "codeRings">,
  gapEquals: (a: string, b: string) => Promise<boolean>
): Promise<Record<string, boolean>> {
  const e = c.forventer;
  // Only steps that changed the board count: a step with no operations is not board use.
  const shown = r.steps.filter(onBoard);
  const used = new Set(shown.flatMap((s) => s.gjør.map((a) => a.type)));
  const checks: Record<string, boolean> = {};
  checks.tavle = e.tavle ? shown.length > 0 : shown.length === 0;
  if (e.felt) checks.felt = e.felt.some((f) => r.fields.includes(f));
  if (e.handlinger) checks.handlinger = e.handlinger.some((h) => used.has(h));
  if (e.luke_fasit !== undefined) {
    let found = false;
    for (const f of r.gapFasits) for (const want of e.luke_fasit) if (!found && (await gapEquals(f, want))) found = true;
    checks.luke_fasit = found;
  }
  if (e.ring_elevlinje !== undefined) checks.ring_elevlinje = r.codeRings.includes(e.ring_elevlinje);
  return checks;
}

// --- the report --------------------------------------------------------------------------------------------------

export type Judgment = {
  /** The run judged (RunRecord.id). */
  run: string;
  case: string;
  config: string;
  korrekthet: number;
  lar_eleven_jobbe: number;
  tavla_bærer: number;
  chatten_i_takt: number;
  pedagogikk: number;
  kritisk_feil: boolean;
  begrunnelse: string;
};

export const SCORE_KEYS = ["korrekthet", "lar_eleven_jobbe", "tavla_bærer", "chatten_i_takt", "pedagogikk"] as const;

export function median(xs: readonly number[]): number {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function quantile(xs: readonly number[], q: number): number {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)} %` : "–");
const sec = (ms: number) => (Number.isFinite(ms) ? (ms / 1000).toFixed(1) : "–");
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");

export type ConfigRow = { config: string; cells: string[] };

/** One row per configuration: validity, time, board use, ✓, chat, judge. */
export function reportRows(cases: readonly TavleCase[], runs: readonly RunRecord[], judgments: readonly Judgment[]): { header: string[]; rows: ConfigRow[] } {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const configs = [...new Set(runs.map((r) => r.config))];
  const header = [
    "config", "n", "gyldig 1. forsøk", "rettingsrunder/svar", "første ord (median)", "første tavlesteg (median / p90)", "ferdig (median)",
    "tavlesteg/svar", "handlinger/steg", "faglige med tavle", "forventet felt", "kodesjekker", "lærersteg ✓", "ord/setning (maks)",
    "matte i chatten/svar", "dommer /10", "kritiske", "input-tokens (med cache)",
  ];
  const rows = configs.map((config) => {
    const rs = runs.filter((r) => r.config === config && !r.failure);
    const faglige = rs.filter((r) => byId.get(r.case)?.faglig !== false);
    const stepsAccepted = rs.map((r) => r.steps.filter((s) => s.accepted));
    const allSteps = stepsAccepted.flat();
    const feltChecks = rs.filter((r) => "felt" in r.checks);
    const codeChecks = rs.flatMap((r) => Object.entries(r.checks).filter(([k]) => k !== "felt" && k !== "tavle").map(([, v]) => v));
    const teacher = rs.reduce((t, r) => ({ total: t.total + r.teacherLines.total, ok: t.ok + r.teacherLines.ok }), { total: 0, ok: 0 });
    const chats = rs.map((r) => chatStats(r.chat));
    const ids = new Set(rs.map((r) => r.id));
    const js = judgments.filter((j) => ids.has(j.run));
    const total = (j: Judgment) => SCORE_KEYS.reduce((s, k) => s + j[k], 0);
    const firstStep = rs.map((r) => r.ms.firstStep ?? NaN);
    const failed = runs.filter((r) => r.config === config && r.failure).length;
    return {
      config,
      cells: [
        config,
        `${rs.length}${failed ? ` (+${failed} feilet)` : ""}`,
        pct(rs.filter((r) => r.refused.length === 0).length, rs.length),
        num(mean(rs.map((r) => r.corrections)), 2),
        `${sec(median(rs.map((r) => r.ms.firstText ?? NaN)))} s`,
        `${sec(median(firstStep))} / ${sec(quantile(firstStep, 0.9))} s`,
        `${sec(median(rs.map((r) => r.ms.done)))} s`,
        num(mean(stepsAccepted.map((s) => s.length))),
        num(mean(allSteps.map((s) => s.gjør.length))),
        pct(faglige.filter((r) => r.steps.some(onBoard)).length, faglige.length),
        pct(feltChecks.filter((r) => r.checks.felt).length, feltChecks.length),
        pct(codeChecks.filter(Boolean).length, codeChecks.length),
        teacher.total ? `${pct(teacher.ok, teacher.total)} (${teacher.ok}/${teacher.total})` : "–",
        `${num(mean(chats.map((c) => c.words / Math.max(c.sentences, 1))))} (${Math.max(0, ...chats.map((c) => c.maxWords))})`,
        num(mean(chats.map((c) => c.boardMath)), 2),
        js.length ? num(mean(js.map(total)), 2) : "–",
        js.length ? String(js.filter((j) => j.kritisk_feil).length) : "–",
        String(Math.round(median(rs.map((r) => r.usage.input + r.usage.cacheRead)))),
      ],
    };
  });
  return { header, rows };
}

export function markdownTable(header: readonly string[], rows: readonly string[][]): string {
  return [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

/** One answer as the judge and the owner read it: the chat, each step's heading and actions, and the board after. */
export function transcript(r: RunRecord, options: { raw?: boolean } = {}): string {
  const lines: string[] = [];
  lines.push(`Chatten (${r.chat.length} setninger):`);
  for (const s of r.chat) lines.push(`> ${s}`);
  lines.push("", "Tavlestegene (godtatt av koden):");
  const accepted = r.steps.filter((s) => s.accepted);
  if (!accepted.length) lines.push("(ingen)");
  for (const [i, s] of accepted.entries()) {
    lines.push(`${i + 1}. ${s.overskrift ? `[${s.overskrift}] ` : ""}«${s.si}»${s.valg ? ` — knapper: ${s.valg.map((v) => `«${v}»`).join(", ")}` : ""}${s.ops ? "" : " (endret ikke tavla)"}`);
    for (const a of s.gjør) lines.push(`   - ${JSON.stringify(a)}`);
  }
  if (r.refused.length) lines.push("", `Avvist av koden (${r.refused.join(", ")}): ${r.reasons.join(" | ")}`);
  lines.push("", "Tavla etter svaret (koden har sjekket ✓ med CAS):", r.board);
  if (options.raw) lines.push("", "Modellens råtekst:", ...r.raw.map((m, i) => `--- melding ${i + 1}\n${m}`));
  const p = r.practice;
  if (p) {
    lines.push("", `Øving: ${p.gapsAnswered} luke(r) besvart riktig${p.closed ? ", oppgaven lukket" : ""}; tilbud: ${p.offer ?? "ingen"}`);
    if (p.closing) lines.push("Avslutningen:", ...p.closing.chat.map((s) => `> ${s}`), ...(p.closing.steps.some((s) => s.accepted) ? ["(skrev tavlesteg)"] : []));
    if (p.task) lines.push(`«Prøv en lignende» → ny tavle etter ${p.msToBoard} ms: ${p.task}`);
    if (p.refusal) lines.push(`«Prøv en lignende» → ingen ny oppgave: ${p.refusal}`);
    if (p.after) lines.push("Etter den nye oppgaven:", ...p.after.chat.map((s) => `> ${s}`), ...(p.after.steps.some((s) => s.accepted) ? ["(skrev tavlesteg)"] : []), ...(p.after.leaks ? ["(røpet svaret)"] : []));
  }
  return lines.join("\n");
}
