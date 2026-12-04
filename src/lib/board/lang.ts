/**
 * The board language v2: what the tutor writes, one step per line of the answer, `{"si": …, "gjør": [ … ]}`. These are
 * the shapes and the limits; the stream reader and the executor (src/lib/board/server/) check references, run the CAS
 * and build what the client draws.
 *
 * The tutor composes and code computes: expressions are Giac syntax (parsed into a tree, never evaluated as code), roles
 * are names bound to expressions, and marks name a term by quoting it (`e.2[2*x*e^x]`). The model writes no LaTeX,
 * numbers to show, coordinates or paths on the board; `tex` is an escape hatch for notation the parser doesn't cover,
 * and is guarded (guard.ts). Messages are Norwegian: they go to the tutor in the correction round.
 */
import { z } from "zod";
import { parseCas } from "@/lib/math/cas-latex";
import { CONSTANTS, GAP, GAP_NAME, MATH_FUNCTIONS, NOTATION_COMMANDS, VARIABLE } from "./expr";

/** Limits enforced in code, not in the instructions: more than this is clutter, for a teacher too. */
export const LIMITS = {
  stepsPerAnswer: 4,
  actionsPerStep: 10,
  fields: 6,
  linesPerField: 16,
  marks: 10,
  arrows: 3,
  roleFamilies: 4,
  /** Role families told apart by colour alone; the rest also carry a sign. */
  colourRoles: 2,
  graphObjects: 24,
  functions: 4,
  sentence: 220,
  heading: 60,
  note: 80,
  task: 600,
  expression: 200,
  tex: 300,
  choices: 3,
  choiceText: 60,
  tableRows: 12,
  tableColumns: 4,
  animationSeconds: 8,
  animationStops: 6,
  answerAnimationSeconds: 24,
  number: 1e6,
} as const;

/** A field's id: it is the first part of every path in it, so lowercase letters and digits. */
export const FIELD_ID = /^[a-z][a-z0-9]{0,11}$/;
/** A graph object's id: f, A, P1, tangent. */
export const OBJECT_ID = /^[A-Za-zÆØÅæøå][A-Za-z0-9_ÆØÅæøå]{0,15}$/;

const fieldId = z.string().regex(FIELD_ID, "id-en må være små bokstaver og tall (høyst 12 tegn), f.eks. «r»");
const objectId = z.string().regex(OBJECT_ID, "id-en må starte med en bokstav (høyst 16 tegn)");

/** Names maths already uses: a parameter or function may not take one, or it would change what an expression means. */
const RESERVED: ReadonlySet<string> = new Set([VARIABLE, ...CONSTANTS, ...MATH_FUNCTIONS, ...NOTATION_COMMANDS]);
/** A parameter's or function's id: it is a name in expressions (and goes to the CAS as its value or definition). */
const nameId = objectId.refine((id) => !RESERVED.has(id), {
  error: (issue) => `id-en «${String(issue.input)}» er et navn matematikken bruker selv; velg et annet, f.eks. a eller h`,
});

const readable = (s: string) => parseCas(s.replaceAll(GAP, ` ${GAP_NAME} `)) !== null;
/** The sign a continuation line starts with (parseLine reads it the same way). */
const LEAD = /^\s*(<=|>=|!=|≤|≥|≠|=(?!=)|<|>)/;

/** An expression in Giac syntax. Names and roles are checked later, when the board's roles are known. */
const expr = z
  .string()
  .trim()
  .min(1, "uttrykket er tomt")
  .max(LIMITS.expression, `uttrykket er lengre enn ${LIMITS.expression} tegn`)
  .refine((s) => !s.includes(GAP), `${GAP} kan bare stå i en luke`)
  .refine(readable, "kan ikke leses som et uttrykk (skriv Giac-syntaks med *, f.eks. 2*x*e^x)");

/** A line of maths: an expression, or one that continues the line before it with its sign («= x^2+2*x+1»). */
const lineExpr = z
  .string()
  .trim()
  .min(1, "linja er tom")
  .max(LIMITS.expression, `uttrykket er lengre enn ${LIMITS.expression} tegn`)
  .refine((s) => !s.includes(GAP), `${GAP} kan bare stå i en luke`)
  .refine((s) => readable(s.replace(LEAD, "")), "kan ikke leses som et uttrykk (skriv Giac-syntaks med *, f.eks. 2*x*e^x)");

/** An expression that may hold the gap □. */
const gapExpr = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.expression)
  .refine((s) => s.split(GAP).length === 2, `luka må ha nøyaktig én ${GAP}`)
  .refine(readable, "kan ikke leses som et uttrykk (skriv Giac-syntaks med *, f.eks. 2*x*e^x)");

const number = z.number().min(-LIMITS.number).max(LIMITS.number);
/** A number the model gives as input (an x value, a window), or an expression code computes it from. */
const value = z.union([number, expr]);
const text = (max: number) => z.string().trim().min(1).max(max, `teksten er lengre enn ${max} tegn`);

/** Where a field goes. Code places it; the model only hints. */
export const PLACE = ["venstre", "høyre", "under"] as const;
const place = z.enum(PLACE).optional();

/** How something comes in: drawn, popped, faded, filled from the left, revealed, term by term, or at once. */
export const ENTRANCES = ["tegn", "sprett", "tone", "fyll", "avdekk", "ledd", "ingen"] as const;
const entrance = z.enum(ENTRANCES).optional();

/** A role for a graph object: one of the tutor's roles by name, or a fixed one. */
const roleRef = z.string().regex(/^(fokus|hjelp|[A-Za-zæøåÆØÅ]{1,12}'?)$/, "rollen må være et rollenavn, «fokus» eller «hjelp»").optional();

/** objekt[.linje][[del]]: `e.2`, `r.1[u'*v]`, `g.f`, `t.r3`. */
export const ADDRESS = /^([A-Za-zÆØÅæøå][A-Za-z0-9_ÆØÅæøå]{0,15})(?:\.([A-Za-z0-9_ÆØÅæøå]{1,16}))?(?:\[(.{1,200})\])?$/;

export type Address = { object: string; part?: string; del?: string };

/** An address split into its object, its line or part, and the quoted term; null when it isn't one. */
export function parseAddress(address: string): Address | null {
  const m = ADDRESS.exec(address.trim());
  if (!m) return null;
  const [, object, part, del] = m;
  return { object, ...(part ? { part } : {}), ...(del ? { del } : {}) };
}

const address = z
  .string()
  .trim()
  .refine((s) => parseAddress(s) !== null, "er ikke en adresse (objekt.linje[del], f.eks. e.2[2*x])");

// --- fields -------------------------------------------------------------------------------------------------------

/**
 * A line of worked maths: `uttrykk` in Giac (a relation, a chain a=b=c, or «= …» continuing the line before), or
 * `tex` for notation the parser doesn't cover (not addressable below the line, not checked). `rolle`: `gitt` (the
 * starting point, not checked), `steg` (checked against the line before; the default after the first line), `regel`
 * (a rule with role letters, not checked).
 */
const lineObject = z
  .strictObject({
    uttrykk: lineExpr.optional(),
    tex: text(LIMITS.tex).optional(),
    rolle: z.enum(["gitt", "steg", "regel"]).optional(),
    rel: z.enum(["=", "⇒", "⇔"]).optional(),
    fordi: text(LIMITS.note).optional(),
  })
  .refine((l) => (l.uttrykk === undefined) !== (l.tex === undefined), "en linje har enten uttrykk eller tex");

/** A line, or just its expression: "x+2" is {"uttrykk": "x+2"}. */
export const lineSchema = z.preprocess((v) => (typeof v === "string" ? { uttrykk: v } : v), lineObject);

const fields = {
  oppgave: z.strictObject({ type: z.literal("oppgave"), id: fieldId, tekst: text(LIMITS.task), plass: place, inn: entrance }),
  utregning: z.strictObject({
    type: z.literal("utregning"),
    id: fieldId,
    plass: place,
    linjer: z.array(lineSchema).min(1).max(LIMITS.linesPerField),
    inn: entrance,
  }),
  elevarbeid: z.strictObject({
    type: z.literal("elevarbeid"),
    id: fieldId,
    linjer: z.array(lineExpr).min(1).max(LIMITS.linesPerField),
    // The sheet read from a photo is put on the board by the upload, never by a step: it waits for the student's
    // approval, which only the upload's reading can give.
    kilde: z
      .literal("tekst", { error: "kilde «bilde» setter koden når eleven sender et bilde; skriv elevens linjer uten kilde" })
      .optional(),
    plass: place,
    inn: entrance,
  }),
  graf: z.strictObject({
    type: z.literal("graf"),
    id: fieldId.default("g"),
    x: z.tuple([number, number]).refine(([a, b]) => a < b, "x-intervallet må gå fra lavt til høyt"),
    y: z
      .tuple([number, number])
      .refine(([a, b]) => a < b, "y-intervallet må gå fra lavt til høyt")
      .optional(),
    plass: place,
    inn: entrance,
  }),
  tabell: z.strictObject({
    type: z.literal("tabell"),
    id: fieldId,
    plass: place,
    variabel: z.string().regex(/^[a-z]$/, "variabelen er én bokstav"),
    verdier: z.array(value).min(1).max(LIMITS.tableRows),
    kolonner: z.array(z.strictObject({ navn: expr, uttrykk: expr })).min(1).max(LIMITS.tableColumns),
    inn: entrance,
  }),
  fortegnslinje: z.strictObject({ type: z.literal("fortegnslinje"), id: fieldId, plass: place, uttrykk: expr, navn: expr.optional(), inn: entrance }),
  tallinje: z
    .strictObject({
      type: z.literal("tallinje"),
      id: fieldId,
      plass: place,
      /** An inequality or equation code solves for the set: x^2-4<0. */
      ulikhet: expr.optional(),
      punkter: z.array(z.strictObject({ x: expr, åpen: z.boolean().optional() })).max(6).optional(),
      intervaller: z.array(z.strictObject({ fra: expr, til: expr, åpenFra: z.boolean().optional(), åpenTil: z.boolean().optional() })).max(4).optional(),
      inn: entrance,
    })
    .refine((t) => t.ulikhet !== undefined || t.punkter?.length || t.intervaller?.length, "tallinja trenger ulikhet, punkter eller intervaller"),
  notat: z.strictObject({ type: z.literal("notat"), id: fieldId, tekst: text(LIMITS.note), ved: address.optional(), inn: entrance }),
  /**
   * Substitution judged by code: the tutor gives the expression and where x goes (a number the task states, or inf);
   * code substitutes into the numerator and the denominator apart, writes the line and says which case it is (a
   * number, 0/0, a/0, ∞/∞).
   */
  innsetting: z.strictObject({ type: z.literal("innsetting"), id: fieldId, uttrykk: expr, mot: value, plass: place, inn: entrance }),
};

// --- graph objects (they go in the board's graph field) -----------------------------------------------------------

const point = z.union([objectId, z.tuple([value, value])]);
const graph = {
  funksjon: z.strictObject({ type: z.literal("funksjon"), id: nameId, uttrykk: expr, rolle: roleRef, inn: entrance }),
  parameter: z.strictObject({
    type: z.literal("parameter"),
    id: nameId,
    verdi: number,
    glider: z.tuple([number, number]).optional(),
  }),
  punkt: z
    .strictObject({ type: z.literal("punkt"), id: objectId, x: value, på: objectId.optional(), y: value.optional(), rolle: roleRef, inn: entrance })
    .refine((p) => (p.på === undefined) !== (p.y === undefined), "et punkt har enten på (en kurve) eller y"),
  hull: z.strictObject({ type: z.literal("hull"), id: objectId, kurve: objectId, x: value, inn: entrance }),
  linje: z.strictObject({
    type: z.literal("linje"),
    id: objectId,
    gjennom: z.union([z.tuple([objectId, objectId]), z.tuple([objectId])]),
    stigning: value.optional(),
    rolle: roleRef,
    inn: entrance,
  }),
  tangent: z.strictObject({ type: z.literal("tangent"), id: objectId, kurve: objectId, x: value, rolle: roleRef, inn: entrance }),
  segment: z.strictObject({ type: z.literal("segment"), id: objectId, fra: point, til: point, stil: z.enum(["hel", "stiplet"]).optional(), rolle: roleRef, inn: entrance }),
  vektor: z.strictObject({ type: z.literal("vektor"), id: objectId, fra: point, til: point, komponenter: z.boolean().optional(), rolle: roleRef, inn: entrance }),
  område: z.strictObject({ type: z.literal("område"), id: objectId, kurve: objectId, fra: value, til: value, mot: objectId.optional(), rolle: roleRef, inn: entrance }),
  intervall: z.strictObject({ type: z.literal("intervall"), id: objectId, fra: value, til: value, tekst: text(LIMITS.note).optional(), inn: entrance }),
  asymptote: z
    .strictObject({ type: z.literal("asymptote"), id: objectId, x: value.optional(), y: value.optional(), inn: entrance })
    .refine((a) => (a.x === undefined) !== (a.y === undefined), "en asymptote har enten x eller y"),
  verdi: z.strictObject({
    type: z.literal("verdi"),
    id: objectId,
    navn: expr,
    uttrykk: expr,
    ved: objectId.optional(),
    desimaler: z.number().int().min(0).max(4).optional(),
  }),
};

// --- roles and marks ----------------------------------------------------------------------------------------------

const roles = z.strictObject({
  type: z.literal("roller"),
  sett: z
    .record(z.string().regex(/^[A-Za-zæøåÆØÅ]{1,12}['′]?$/, "rollenavnet er bokstaver, og ′ for den deriverte"), expr)
    .refine((s) => Object.keys(s).length >= 1 && Object.keys(s).length <= 2 * LIMITS.roleFamilies, `høyst ${LIMITS.roleFamilies} roller med deriverte`),
});

const markBase = { id: objectId.optional(), inn: entrance };
const marks = {
  tusj: z.strictObject({ type: z.literal("tusj"), mål: address, tekst: text(LIMITS.note).optional(), ...markBase }),
  ring: z.strictObject({ type: z.literal("ring"), mål: address, tekst: text(LIMITS.note).optional(), ...markBase }),
  stryk: z.strictObject({ type: z.literal("stryk"), mål: address, ...markBase }),
  understrek: z.strictObject({ type: z.literal("understrek"), mål: address, ...markBase }),
  pil: z.strictObject({ type: z.literal("pil"), fra: address, til: address, tekst: text(LIMITS.note).optional(), ...markBase }),
  lapp: z.strictObject({ type: z.literal("lapp"), mål: address, tekst: text(LIMITS.note), ...markBase }),
  /**
   * A line with a gap where □ stands, in field `i`. The fasit stays on the server. `svar`: the gap is the task's final
   * answer (not a step on the way); answered right, with no gap left open, the task is finished.
   */
  luke: z.strictObject({
    type: z.literal("luke"),
    id: objectId,
    i: fieldId,
    uttrykk: gapExpr,
    fasit: expr.optional(),
    svar: z.literal(true).optional(),
    tekst: text(LIMITS.note).optional(),
    inn: entrance,
  }),
  /**
   * «Her mangler noe»: on a line that should follow from the one before, code works out with the CAS whether a factor
   * or a term is missing, and draws an empty box where it goes, with code's own label.
   */
  mangler: z.strictObject({ type: z.literal("mangler"), mål: address, inn: entrance }),
  /** A short glow (2.4 s), not a lasting mark. */
  uthev: z.strictObject({ type: z.literal("uthev"), mål: address, tekst: text(LIMITS.note).optional() }),
};

// --- time ---------------------------------------------------------------------------------------------------------

const time = {
  animer: z.strictObject({
    type: z.literal("animer"),
    parameter: objectId,
    til: number,
    sekunder: z.number().positive().max(LIMITS.animationSeconds).optional(),
    stopp: z.array(number).max(LIMITS.animationStops).optional(),
    skala: z.literal("log").optional(),
    samtidig: z.boolean().optional(),
  }),
  flytt: z.strictObject({
    type: z.literal("flytt"),
    punkt: objectId,
    til: number,
    fra: number.optional(),
    sekunder: z.number().positive().max(LIMITS.animationSeconds).optional(),
  }),
  vent: z.strictObject({ type: z.literal("vent"), sekunder: z.number().positive().max(3) }),
  fjern: z.strictObject({ type: z.literal("fjern"), id: objectId }),
  tøm: z.strictObject({ type: z.literal("tøm") }),
};

export const actionSchema = z.discriminatedUnion("type", [
  fields.oppgave, fields.utregning, fields.elevarbeid, fields.graf, fields.tabell, fields.fortegnslinje, fields.tallinje, fields.notat, fields.innsetting,
  graph.funksjon, graph.parameter, graph.punkt, graph.hull, graph.linje, graph.tangent, graph.segment, graph.vektor, graph.område,
  graph.intervall, graph.asymptote, graph.verdi,
  roles,
  marks.tusj, marks.ring, marks.stryk, marks.understrek, marks.pil, marks.lapp, marks.luke, marks.mangler, marks.uthev,
  time.animer, time.flytt, time.vent, time.fjern, time.tøm,
]);

export type Action = z.infer<typeof actionSchema>;
export type ActionType = Action["type"];
export type BoardLine = z.infer<typeof lineSchema>;

export const FIELD_TYPES = Object.keys(fields) as (keyof typeof fields)[];
export const GRAPH_TYPES = Object.keys(graph) as (keyof typeof graph)[];
export const MARK_TYPES = Object.keys(marks) as (keyof typeof marks)[];
export const TIME_TYPES = Object.keys(time) as (keyof typeof time)[];

/** One step: a sentence for the chat, what happens on the board, and (last step only) 2–3 answer buttons. */
export const stepSchema = z.strictObject({
  overskrift: text(LIMITS.heading).optional(),
  si: text(LIMITS.sentence),
  gjør: z.array(actionSchema).max(LIMITS.actionsPerStep, `høyst ${LIMITS.actionsPerStep} handlinger i et steg`).default([]),
  valg: z.array(text(LIMITS.choiceText)).min(2).max(LIMITS.choices).optional(),
});

export type Step = z.infer<typeof stepSchema>;

/** A step as the tutor wrote it, or the Norwegian reasons it was refused. */
export function parseStep(input: unknown): { ok: true; step: Step } | { ok: false; message: string } {
  const res = stepSchema.safeParse(input);
  return res.success ? { ok: true, step: res.data } : { ok: false, message: describeIssues(res.error) };
}

/** Zod's issues as one short Norwegian message with where each is: «gjør[1].linjer[0]: …». */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 4)
    .map((issue) => {
      const where = issue.path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");
      let message = issue.message;
      if (issue.code === "invalid_union" && issue.path.at(-1) === "type") message = "ukjent handling";
      if (issue.code === "unrecognized_keys") message = `ukjente felt: ${issue.keys.join(", ")}`;
      return where ? `${where}: ${message}` : message;
    })
    .join("; ");
}

/**
 * Rules over the whole answer so far (the stream reader calls this after each step): at most four steps, buttons only
 * in the last step, and buttons and a gap never in the same answer, so the student answers in one place.
 */
export function answerProblem(steps: readonly Step[]): string | null {
  if (steps.length > LIMITS.stepsPerAnswer) return `høyst ${LIMITS.stepsPerAnswer} steg i et svar`;
  const withChoices = steps.findIndex((s) => s.valg);
  if (withChoices >= 0 && withChoices < steps.length - 1) return "valg kan bare stå i siste steg";
  const gap = steps.some((s) => s.gjør.some((a) => a.type === "luke"));
  if (gap && withChoices >= 0) return "luke og valg kan ikke stå i samme svar";
  const seconds = steps.flatMap((s) => s.gjør).reduce((t, a) => t + (a.type === "animer" || a.type === "flytt" ? (a.sekunder ?? 3) : 0), 0);
  if (seconds > LIMITS.answerAnimationSeconds) return `animasjonene er til sammen over ${LIMITS.answerAnimationSeconds} s`;
  return null;
}

/** What the board holds now, for the limits on what a new action may add. */
export type BoardCounts = {
  fields: number;
  /** Lines per field id. */
  lines: Readonly<Record<string, number>>;
  marks: number;
  arrows: number;
  graphObjects: number;
  functions: number;
};

/** The limit an action would break on this board, or null. A field or object with an id already there replaces it. */
export function limitProblem(board: BoardCounts, action: Action, replaces = false): string | null {
  const t = action.type;
  if ((FIELD_TYPES as string[]).includes(t) && !replaces && board.fields >= LIMITS.fields) return `høyst ${LIMITS.fields} felt på tavla (bruk fjern eller tøm)`;
  if (t === "utregning" || t === "elevarbeid") {
    const total = (replaces ? 0 : (board.lines[action.id] ?? 0)) + action.linjer.length;
    if (total > LIMITS.linesPerField) return `høyst ${LIMITS.linesPerField} linjer i ${action.id}`;
  }
  if (t === "luke" && (board.lines[action.i] ?? 0) + 1 > LIMITS.linesPerField) return `høyst ${LIMITS.linesPerField} linjer i ${action.i}`;
  if ((MARK_TYPES as string[]).includes(t) && t !== "uthev" && t !== "luke" && t !== "mangler" && board.marks >= LIMITS.marks) return `høyst ${LIMITS.marks} merker på tavla (bruk fjern)`;
  if (t === "pil" && board.arrows >= LIMITS.arrows) return `høyst ${LIMITS.arrows} piler på tavla`;
  if ((GRAPH_TYPES as string[]).includes(t) && !replaces && board.graphObjects >= LIMITS.graphObjects) return `høyst ${LIMITS.graphObjects} objekter i grafen`;
  if (t === "funksjon" && !replaces && board.functions >= LIMITS.functions) return `høyst ${LIMITS.functions} funksjoner i grafen`;
  return null;
}
