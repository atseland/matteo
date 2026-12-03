/**
 * What the server streams to the client for each board step that code accepted (the `data-tavle` part of the chat
 * stream), and how the client applies it. A step carries the tutor's sentence and the changes to the drawn board as
 * operations: fields and marks added or replaced by id, removed, the legend, and the effects that are not lasting
 * content (a glow, an animation, a pause, focus on a gap). Every field, mark and legend entry is validated with the
 * board's own schemas (content.ts) on the server before it is sent, and the board it leads to is validated whole.
 *
 * Pure: shared by the server (src/lib/board/server/) and the canvas.
 */
import { z } from "zod";
import { fieldViewSchema, legendEntrySchema, markViewSchema, type BoardView, type FieldView, type LegendEntry, type MarkView } from "./content";
import { ENTRANCES } from "./lang";
import { ROLE_SLOTS } from "./roles";

const entrance = z.enum(ENTRANCES);
/** How each new or changed thing comes in, by id: a field, a line (`e.2`), a graph object or a mark. */
const entrances = z.record(z.string().max(64), entrance).optional();

export const boardOpSchema = z.discriminatedUnion("op", [
  /** Adds a field, or replaces the field with the same id where it stands. */
  z.strictObject({ op: z.literal("felt"), field: fieldViewSchema, enter: entrances }),
  /** Adds a mark, or replaces the mark with the same id. */
  z.strictObject({ op: z.literal("merke"), mark: markViewSchema, enter: entrances }),
  /** Removes a field or a mark (and the marks on a removed field). */
  z.strictObject({ op: z.literal("fjern"), id: z.string().max(64) }),
  z.strictObject({ op: z.literal("tøm") }),
  /** The fields and marks in this order (after a field was removed and made again in the same step). */
  z.strictObject({ op: z.literal("ordne"), fields: z.array(z.string().max(64)).max(32), marks: z.array(z.string().max(64)).max(64) }),
  z.strictObject({ op: z.literal("forklaring"), legend: z.array(legendEntrySchema) }),
  /** A short glow on a target (2.4 s); not kept. */
  z.strictObject({ op: z.literal("uthev"), target: z.string().max(64), text: z.string().max(80).optional() }),
  /** A parameter runs to a value; the stored board already holds the end value. */
  z.strictObject({
    op: z.literal("animer"),
    graph: z.string(),
    parameter: z.string(),
    from: z.number(),
    to: z.number(),
    seconds: z.number().positive().max(8),
    stops: z.array(z.number()).max(6).optional(),
    log: z.boolean().optional(),
    together: z.boolean().optional(),
  }),
  /** A point glides along its curve; the stored board already holds where it ends. */
  z.strictObject({ op: z.literal("flytt"), graph: z.string(), point: z.string(), from: z.number(), to: z.number(), seconds: z.number().positive().max(8) }),
  z.strictObject({ op: z.literal("vent"), seconds: z.number().positive().max(3) }),
  /** The gap the student answers in gets focus. */
  z.strictObject({ op: z.literal("fokus"), gap: z.string().max(64) }),
]);

export type BoardOp = z.infer<typeof boardOpSchema>;

/** A piece of maths in the sentence ($u'$, $2x$) and the role slot it is coloured with, as on the board. */
const colourSchema = z.strictObject({ math: z.string().max(200), slot: z.enum(ROLE_SLOTS) });

export const boardStepSchema = z.strictObject({
  /**
   * The step's own id, given by the server before it is stored (board_steps.id). A pointing names it with the
   * version: a version is used again when the steps of a lost answer are dropped, an id never is.
   */
  id: z.uuid().optional(),
  /** The board's version after this step; the pointer refers to it. */
  version: z.number().int().positive(),
  /** The step's number in the answer, from 1. */
  n: z.number().int().positive(),
  /**
   * A step the model was still writing is shown action by action: each part is stored and sent as a step of its own
   * (its own version and id), numbered from 1. Only the first part carries the sentence, the heading and the colours;
   * a later part (`part` > 1) continues the same step on the board. Absent on a step shown whole.
   */
  part: z.number().int().positive().max(16).optional(),
  overskrift: z.string().max(60).optional(),
  si: z.string().max(220),
  colours: z.array(colourSchema).max(12),
  valg: z.array(z.string().max(60)).min(2).max(3).optional(),
  ops: z.array(boardOpSchema).max(40),
});

export type BoardStep = z.infer<typeof boardStepSchema>;

/** A board with nothing on it. */
export const EMPTY_VIEW: BoardView = { fields: [], marks: [], legend: [] };

const markTargets = (m: MarkView) => (m.kind === "pil" ? [m.from, m.to] : [m.target]);
const under = (path: string, id: string) => path === id || path.startsWith(`${id}.`);

/** The board after a step's operations. Effects (glow, animations, pauses, focus) leave the content as it is. */
export function applyOps(view: BoardView, ops: readonly BoardOp[]): BoardView {
  let fields: FieldView[] = [...view.fields];
  let marks: MarkView[] = [...view.marks];
  let legend: LegendEntry[] = view.legend;
  for (const op of ops) {
    switch (op.op) {
      case "felt": {
        const i = fields.findIndex((f) => f.id === op.field.id);
        if (i >= 0) fields[i] = op.field;
        else fields.push(op.field);
        break;
      }
      case "merke": {
        const i = marks.findIndex((m) => m.id === op.mark.id);
        if (i >= 0) marks[i] = op.mark;
        else marks.push(op.mark);
        break;
      }
      case "fjern":
        fields = fields.filter((f) => f.id !== op.id);
        marks = marks.filter((m) => m.id !== op.id && !markTargets(m).some((t) => under(t, op.id)));
        break;
      case "tøm":
        fields = [];
        marks = [];
        legend = [];
        break;
      case "forklaring":
        legend = op.legend;
        break;
      case "ordne": {
        const at = (ids: readonly string[], id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
        fields = [...fields].sort((p, q) => at(op.fields, p.id) - at(op.fields, q.id));
        marks = [...marks].sort((p, q) => at(op.marks, p.id) - at(op.marks, q.id));
        break;
      }
      default:
        break;
    }
  }
  return { fields, marks, legend };
}

/**
 * The operations that turn one board into the next: changed fields and marks by id (in the order of the new board),
 * removals, and the legend when it changed. Effects are added by the caller.
 */
export function diffViews(before: BoardView, after: BoardView): BoardOp[] {
  const ops: BoardOp[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (before.fields.length && !after.fields.length && !after.marks.length) return [{ op: "tøm" }, ...(after.legend.length ? [{ op: "forklaring" as const, legend: after.legend }] : [])];
  const afterFields = new Set(after.fields.map((f) => f.id));
  const afterMarks = new Set(after.marks.map((m) => m.id));
  for (const f of before.fields) if (!afterFields.has(f.id)) ops.push({ op: "fjern", id: f.id });
  for (const m of before.marks) {
    // A mark on a removed field goes with it on the client.
    const gone = !afterMarks.has(m.id);
    const withField = markTargets(m).some((t) => before.fields.some((f) => !afterFields.has(f.id) && under(t, f.id)));
    if (gone && !withField) ops.push({ op: "fjern", id: m.id });
  }
  // Fields keep their place when replaced; a new field goes last, so the order of the new board must extend the old.
  for (const f of after.fields) {
    const old = before.fields.find((b) => b.id === f.id);
    if (!old || !same(old, f)) ops.push({ op: "felt", field: f });
  }
  for (const m of after.marks) {
    const old = before.marks.find((b) => b.id === m.id);
    if (!old || !same(old, m)) ops.push({ op: "merke", mark: m });
  }
  if (!same(before.legend, after.legend)) ops.push({ op: "forklaring", legend: after.legend });
  // The client keeps a replaced field where it stood; when the new board orders them otherwise, say so.
  const applied = applyOps(before, ops);
  const ids = (v: BoardView) => [v.fields.map((f) => f.id), v.marks.map((m) => m.id)];
  if (!same(ids(applied), ids(after))) ops.push({ op: "ordne", fields: after.fields.map((f) => f.id), marks: after.marks.map((m) => m.id) });
  return ops;
}

/** Whether a step continues the step before it on the board (a later part of a step shown action by action). */
export const isContinuation = (step: Pick<BoardStep, "part">) => (step.part ?? 1) > 1;
