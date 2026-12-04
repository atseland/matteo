/**
 * The board's content as code built it: what the server stores, sends to the client and the canvas draws. Nothing in
 * it is the model's own text except sentences and notes (drawn as text, never as HTML); every formula is LaTeX code
 * printed from the tree (terms.ts) with \htmlData only the board's KaTeX options trust, and every number was computed
 * by the CAS. The fasit of a gap is never in it.
 *
 * Two layers: fields (content with ids, placed by code in columns) and marks (what the teacher did to the content,
 * targeting a path: a line, or a term down to one factor). The schema validates a stored board before it is drawn.
 */
import { z } from "zod";
import { casToLatex } from "@/lib/math/cas-latex";
import { TERM_PATH } from "@/lib/math/katex";
import { ROLE_SLOTS, roleNameLatex, roleSlot, type Role } from "./roles";
import { speak } from "./speech";
import type { AddressedLine } from "./terms";

const path = z.string().regex(TERM_PATH);

/**
 * What a mark can point at: a term path (TERM_PATH, the only kind KaTeX ever trusts), or a graph object by the id the
 * tutor gave it (`g.A`, `g.P1`), which is drawn by the canvas, never by KaTeX. The field id is lowercase; the rest
 * are segments of letters, digits, _ and - (æøå included).
 */
export const TARGET_PATH = /^[a-z][a-z0-9]{0,11}(\.[A-Za-z0-9_\-æøåÆØÅ]{1,16}){0,16}$/;
/** A term path code made (however deep), or a graph object. */
const target = z
  .string()
  .max(64)
  .refine((s) => TERM_PATH.test(s) || TARGET_PATH.test(s), "er ikke en sti koden har laget");

/** A graph object's target path: the graph field's id and the object's id as written (`g.A`). */
export function objectPath(field: string, object: string): string {
  return `${field}.${object}`;
}
const latex = z.string().max(20_000);
const slot = z.enum(ROLE_SLOTS);
const column = z.enum(["venstre", "høyre"]);

/** One addressed node: see Term in terms.ts. */
export const termSchema = z.strictObject({
  path,
  parent: path.nullable(),
  children: z.array(path),
  giac: z.string(),
  speech: z.string().nullable(),
  roles: z.array(z.string()),
  slot: slot.optional(),
  gap: z.literal(true).optional(),
});

/**
 * A line in a worked calculation or the student's work. `align` is the LaTeX in two parts (left side, and the rest
 * from the first sign), so lines align on it; a `tex` line has only `rest`, and no terms below the line. `check` is
 * set only by code (✓ for ok; the student's line that doesn't hold is ringed by a mark; the teacher's never shows).
 */
export const lineViewSchema = z.strictObject({
  id: path,
  kind: z.enum(["uttrykk", "tex"]),
  role: z.enum(["gitt", "steg", "regel", "elev"]),
  align: z.strictObject({ lhs: latex.nullable(), rest: latex }),
  terms: z.array(termSchema),
  speech: z.string().nullable(),
  /** The Giac text: what the student corrects when the transcription is wrong. */
  source: z.string(),
  check: z.enum(["ok", "feil", "uavklart"]).nullable(),
  /** Values the step is true without (Giac text): «for x ≠ 2» by the ✓. */
  domain: z.strictObject({ variable: z.string(), excluded: z.array(z.string()) }).optional(),
  rel: z.enum(["=", "⇒", "⇔"]).optional(),
  fordi: z.string().max(80).optional(),
  /** The gap's id when the line has one; its answer stays on the server. */
  gap: z.string().optional(),
  /** The gap's instance: what an answer to it names, so it can't fill a later gap with the same id. */
  gapKey: z.string().max(64).optional(),
  /** The student's last answer in the gap that didn't hold (or couldn't be checked), typeset by code. */
  attempt: z.strictObject({ latex, check: z.enum(["feil", "uavklart"]) }).optional(),
  /** «Her mangler noe»: the empty box code drew in the line (a term, as a gap's box is) and code's label for it. */
  missing: z.strictObject({ kind: z.enum(["faktor", "ledd"]), label: z.string().max(40), path, filled: z.literal(true).optional() }).optional(),
});

const xy = z.tuple([z.number(), z.number()]);

export const graphObjectSchema = z.discriminatedUnion("kind", [
  /** A curve: the client samples `giac` with evaluate() (expr.ts), with the graph's parameters. */
  z.strictObject({ kind: z.literal("kurve"), id: z.string(), giac: z.string(), label: latex, slot: slot.optional() }),
  z.strictObject({ kind: z.literal("punkt"), id: z.string(), x: z.number(), y: z.number(), on: z.string().optional(), slot: slot.optional() }),
  /** A hole: drawn as an open ring; its height is never written. */
  z.strictObject({ kind: z.literal("hull"), id: z.string(), curve: z.string(), x: z.number(), y: z.number() }),
  z.strictObject({ kind: z.enum(["linje", "tangent"]), id: z.string(), through: xy, slope: z.number().nullable(), slot: slot.optional() }),
  z.strictObject({ kind: z.enum(["segment", "vektor"]), id: z.string(), from: xy, to: xy, dashed: z.boolean(), components: z.boolean(), slot: slot.optional() }),
  z.strictObject({ kind: z.literal("område"), id: z.string(), curve: z.string(), from: z.number(), to: z.number(), against: z.string().optional(), slot: slot.optional() }),
  z.strictObject({ kind: z.literal("intervall"), id: z.string(), from: z.number(), to: z.number(), text: z.string().optional() }),
  z.strictObject({ kind: z.literal("asymptote"), id: z.string(), x: z.number().optional(), y: z.number().optional() }),
  z.strictObject({ kind: z.literal("verdi"), id: z.string(), name: latex, value: latex, at: z.string().optional() }),
]);

const fieldBase = { id: z.string(), column };

export const fieldViewSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("oppgave"), ...fieldBase, text: z.string() }),
  z.strictObject({ kind: z.literal("utregning"), ...fieldBase, lines: z.array(lineViewSchema) }),
  z.strictObject({
    kind: z.literal("elevarbeid"),
    ...fieldBase,
    lines: z.array(lineViewSchema),
    source: z.enum(["bilde", "tekst"]),
    /** Whether the student has approved the transcription (photo flow): until then nothing is explained. */
    confirmed: z.boolean(),
    /** The reading's id (a photo's): what the student approves. */
    reading: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("graf"),
    ...fieldBase,
    x: xy,
    y: xy,
    parameters: z.array(z.strictObject({ id: z.string(), value: z.number(), slider: xy.optional() })),
    objects: z.array(graphObjectSchema),
  }),
  z.strictObject({
    kind: z.literal("tabell"),
    ...fieldBase,
    /** Cells are LaTeX of CAS values; addressable as <id>.r<row>.c<col>. */
    header: z.array(latex),
    rows: z.array(z.strictObject({ x: latex, cells: z.array(latex) })),
  }),
  z.strictObject({
    kind: z.literal("fortegnslinje"),
    ...fieldBase,
    points: z.array(latex),
    /** One row per factor and one for the product: a sign per interval, 0 or × (undefined) at each point. */
    rows: z.array(z.strictObject({ label: latex, signs: z.array(z.enum(["+", "-"])), at: z.array(z.enum(["0", "×", ""])) })),
  }),
  z.strictObject({
    kind: z.literal("tallinje"),
    ...fieldBase,
    points: z.array(z.strictObject({ x: z.number(), label: latex, open: z.boolean() })),
    intervals: z.array(z.strictObject({ from: z.number().nullable(), to: z.number().nullable(), openFrom: z.boolean(), openTo: z.boolean() })),
  }),
  z.strictObject({ kind: z.literal("notat"), ...fieldBase, text: z.string(), at: target.optional() }),
]);

/** A mark targets a path; `byCode` marks (the ring round the first line that doesn't hold) are set by code only. */
export const markViewSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["tusj", "ring", "stryk", "understrek"]), id: z.string(), target, text: z.string().optional(), byCode: z.boolean() }),
  z.strictObject({ kind: z.literal("pil"), id: z.string(), from: target, to: target, text: z.string().optional() }),
  z.strictObject({ kind: z.literal("lapp"), id: z.string(), target, text: z.string() }),
]);

/** A role in the legend under the board («u = x²»), in its slot's colour and sign. */
export const legendEntrySchema = z.strictObject({ name: z.string(), slot, latex, speech: z.string().nullable() });

export const boardViewSchema = z.strictObject({
  fields: z.array(fieldViewSchema),
  marks: z.array(markViewSchema),
  legend: z.array(legendEntrySchema),
});

export type TermView = z.infer<typeof termSchema>;
export type LineView = z.infer<typeof lineViewSchema>;
export type GraphObjectView = z.infer<typeof graphObjectSchema>;
export type FieldView = z.infer<typeof fieldViewSchema>;
export type MarkView = z.infer<typeof markViewSchema>;
export type LegendEntry = z.infer<typeof legendEntrySchema>;
export type BoardView = z.infer<typeof boardViewSchema>;

/** What code knows about a line besides its maths: its role, the CAS check, and the tutor's margin note. */
export type LineExtra = Pick<LineView, "role" | "check"> & Partial<Pick<LineView, "domain" | "rel" | "fordi" | "gap" | "gapKey" | "attempt" | "missing">>;

/** An addressed line (terms.ts) as the client gets it. */
export function lineView(line: AddressedLine, extra: LineExtra): LineView {
  return {
    id: line.id,
    kind: "uttrykk",
    align: line.align,
    terms: line.terms,
    speech: line.terms[0]?.speech ?? null,
    source: line.source,
    ...extra,
  };
}

/**
 * A line in the tutor's own LaTeX (the escape hatch): one target for marks, no terms, never checked. Run texProblem
 * (guard.ts) on it first.
 */
export function texLineView(id: string, tex: string, extra: Omit<LineExtra, "check">): LineView {
  return { id, kind: "tex", align: { lhs: null, rest: tex }, terms: [], speech: null, source: "", check: null, ...extra };
}

/** The legend under the board: each role's name = its expression, in the role's slot. */
export function roleLegend(roles: readonly Role[]): LegendEntry[] {
  return roles.map((role) => {
    const s = roleSlot(role);
    const expr = casToLatex(role.expr) ?? role.expr.replace(/[\\{}$&#^_%~]/g, "");
    const speech = speak(role.node, new Set(roles.map((r) => r.family)));
    const name = role.derived ? `${role.family} derivert` : role.family;
    return { name: role.name, slot: s, latex: `${roleNameLatex(role.name)} = \\htmlData{r=${s}}{${expr}}`, speech: speech ? `${name} er ${speech}` : null };
  });
}
