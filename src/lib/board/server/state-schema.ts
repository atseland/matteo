/**
 * The stored board (state.ts) as a schema, for a board that comes from outside the executor: a guest example's board
 * (data/showcase/) is checked with it when it is read, so a fixture missing a field the board needs is refused before
 * it is copied to a guest. The views inside it (graph objects, finished fields, marks) are checked with the drawn
 * board's own schemas (content.ts), and a graph object's definition with the tutor's action schema (lang.ts).
 */
import { z } from "zod";
import { fieldViewSchema, graphObjectSchema, lineViewSchema, markViewSchema } from "../content";
import { actionSchema } from "../lang";
import type { BoardSecrets, BoardState, GraphActionType, LineState } from "./state";

const GRAPH_ACTIONS = ["funksjon", "punkt", "hull", "linje", "tangent", "segment", "vektor", "område", "intervall", "asymptote", "verdi"] as const satisfies readonly GraphActionType[];
const column = z.enum(["venstre", "høyre"]);
const view = lineViewSchema.shape;

const lineStateSchema = z.strictObject({
  source: z.string().nullable(),
  tex: z.string().optional(),
  raw: z.string().optional(),
  role: view.role,
  check: view.check,
  domain: view.domain,
  rel: view.rel,
  fordi: z.string().optional(),
  gap: z.string().optional(),
  gapKey: z.string().optional(),
  attempt: z.strictObject({ source: z.string(), check: z.enum(["feil", "uavklart"]) }).optional(),
  dels: z.array(z.string()),
  subst: z
    .strictObject({ expr: z.string(), at: z.string(), case: z.enum(["tall", "0/0", "a/0", "∞/∞", "uendelig", "uavgjort"]), value: z.string().optional() })
    .optional(),
  refuted: z.literal(true).optional(),
  missing: z.strictObject({ kind: z.enum(["faktor", "ledd"]), shown: z.string(), path: z.string(), filled: z.string().optional() }).optional(),
}) satisfies z.ZodType<LineState>;

/** A graph object's definition: one of the tutor's graph actions, as the action schema reads it (kept as written). */
const graphDef = z.custom<Extract<z.infer<typeof actionSchema>, { type: GraphActionType }>>((v) => {
  const parsed = actionSchema.safeParse(v);
  return parsed.success && (GRAPH_ACTIONS as readonly string[]).includes(parsed.data.type);
}, "er ikke en grafhandling");

const finishedView = fieldViewSchema.refine((v) => !["utregning", "elevarbeid", "graf"].includes(v.kind), "er ikke et ferdig felt");

const fieldStateSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("utregning"), id: z.string(), column, lines: z.array(lineStateSchema) }),
  z.strictObject({
    kind: z.literal("elevarbeid"),
    id: z.string(),
    column,
    lines: z.array(lineStateSchema),
    source: z.enum(["bilde", "tekst"]),
    confirmed: z.boolean(),
    reading: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("graf"),
    id: z.string(),
    column,
    x: z.tuple([z.number(), z.number()]),
    y: z.tuple([z.number(), z.number()]).nullable(),
    parameters: z.array(z.strictObject({ id: z.string(), value: z.number(), slider: z.tuple([z.number(), z.number()]).optional() })),
    objects: z.array(z.strictObject({ def: graphDef, view: graphObjectSchema })),
  }),
  z.strictObject({ kind: z.literal("ferdig"), id: z.string(), view: finishedView }),
]);

export const boardStateSchema = z.strictObject({
  version: z.number().int().min(0),
  roles: z.array(z.strictObject({ name: z.string(), expr: z.string(), added: z.boolean(), held: z.boolean().optional() })),
  fields: z.array(fieldStateSchema),
  marks: z.array(markViewSchema),
  counter: z.number().int().min(0),
  substitution: z.strictObject({ field: z.string(), expr: z.string(), at: z.string(), direction: z.union([z.literal(0), z.literal(1), z.literal(-1)]) }).optional(),
}) as z.ZodType<BoardState>;

export const boardSecretsSchema = z.strictObject({
  gaps: z.record(
    z.string(),
    z.strictObject({
      fasit: z.string().nullable(),
      line: z.string(),
      field: z.string(),
      answered: z.boolean().optional(),
      key: z.string().optional(),
      final: z.boolean().optional(),
    })
  ),
  missing: z.record(z.string(), z.string()).optional(),
}) satisfies z.ZodType<BoardSecrets>;

/**
 * Where a board and its secrets disagree about the gaps: a gap drawn on the board with no secret (or a secret of
 * another field or instance), and a gap not yet answered that the board no longer draws. An answered gap's line is
 * replaced by the answer, so its secret may outlive it.
 */
export function gapMismatches(state: BoardState, secrets: BoardSecrets): string[] {
  const problems: string[] = [];
  const drawn = new Set<string>();
  for (const field of state.fields) {
    if (field.kind !== "utregning" && field.kind !== "elevarbeid") continue;
    for (const line of field.lines) {
      if (!line.gap) continue;
      drawn.add(line.gap);
      const secret = Object.hasOwn(secrets.gaps, line.gap) ? secrets.gaps[line.gap] : undefined;
      if (!secret) problems.push(`luka ${line.gap} i ${field.id} har ingen fasit`);
      else if (secret.field !== field.id || secret.key !== line.gapKey) problems.push(`luka ${line.gap} i ${field.id} er ikke den i fasiten`);
    }
  }
  for (const [gap, secret] of Object.entries(secrets.gaps)) {
    if (!secret.answered && !drawn.has(gap)) problems.push(`luka ${gap} er åpen, men står ikke på tavla`);
  }
  return problems;
}
