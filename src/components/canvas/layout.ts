/**
 * How code places a board's content: two columns when the board is wide, one in the order the fields arrived when it
 * is narrow; and where each piece of text a mark or a note carries stands (under the line it is about, in the flow, so
 * it can't cover anything).
 */
import type { BoardView, FieldView, LineView, MarkView } from "@/lib/board/content";

/** From this canvas width (px) the board has two columns, and arrows are drawn between them. */
export const WIDE_FROM = 720;

export type LinesField = Extract<FieldView, { kind: "utregning" | "elevarbeid" }>;
export type GraphField = Extract<FieldView, { kind: "graf" }>;

export const hasLines = (field: FieldView): field is LinesField => field.kind === "utregning" || field.kind === "elevarbeid";

/** Whether `path` is `id` or something below it. */
export const within = (path: string, id: string) => path === id || path.startsWith(`${id}.`);

export type Owner =
  | { kind: "line"; id: string; field: LinesField; line: LineView; number: number }
  | { kind: "field"; id: string; field: FieldView };

/** The line a path is in, else the field; null when the board has neither. */
export function ownerOf(view: BoardView, path: string): Owner | null {
  const field = view.fields.find((f) => within(path, f.id));
  if (!field) return null;
  if (hasLines(field)) {
    const i = field.lines.findIndex((l) => within(path, l.id));
    if (i >= 0) return { kind: "line", id: field.lines[i].id, field, line: field.lines[i], number: i + 1 };
  }
  return { kind: "field", id: field.id, field };
}

/** A piece of text on the board that belongs to a target: a mark's words, a lapp, or a note fixed «ved» something. */
export type Note = { id: string; target: string; text: string };

export type Placement = {
  /** Notes by the id of the line or field they stand under. */
  notes: Map<string, Note[]>;
  /** The fields that are drawn as fields: a note fixed to something on the board stands there instead. */
  fields: FieldView[];
};

export function placeNotes(view: BoardView): Placement {
  const notes = new Map<string, Note[]>();
  const add = (note: Note) => {
    const owner = ownerOf(view, note.target);
    if (!owner) return false;
    notes.set(owner.id, [...(notes.get(owner.id) ?? []), note]);
    return true;
  };
  const fields = view.fields.filter((f) => !(f.kind === "notat" && f.at && !within(f.at, f.id) && add({ id: f.id, target: f.at, text: f.text })));
  for (const mark of view.marks) {
    const text = mark.kind === "lapp" ? mark.text : "text" in mark ? mark.text : undefined;
    // An arrow's words stand where it points.
    if (text) add({ id: mark.id, target: mark.kind === "pil" ? mark.to : mark.target, text });
  }
  return { notes, fields };
}

/**
 * The columns on a wide board, or null when there is nothing to put side by side (everything stands in one column,
 * in the order it arrived).
 */
export function columnsOf(fields: readonly FieldView[]): { left: FieldView[]; right: FieldView[] } | null {
  const left = fields.filter((f) => f.column === "venstre");
  const right = fields.filter((f) => f.column === "høyre");
  return left.length && right.length ? { left, right } : null;
}

/** The room between two fields of a column, px. */
export const FIELD_GAP = 32;

/**
 * Two columns over one list of fields (so no field's element ever moves): each field's place in a grid of 1 px rows,
 * stacked under the field before it in its own column. Null until every field's height is known.
 */
export function columnRows(fields: readonly FieldView[], heights: Readonly<Record<string, number>>): Map<string, { start: number; span: number }> | null {
  const last = new Map(fields.map((f) => [f.column, f.id]));
  const next = new Map<FieldView["column"], number>();
  const rows = new Map<string, { start: number; span: number }>();
  for (const f of fields) {
    if (!Object.hasOwn(heights, f.id)) return null;
    const start = next.get(f.column) ?? 1;
    const span = Math.ceil(heights[f.id]) + (last.get(f.column) === f.id ? 0 : FIELD_GAP);
    rows.set(f.id, { start, span });
    next.set(f.column, start + span);
  }
  return rows;
}

/** Each arrow's number, from 1 in the order of the marks: what its pair of badges shows on one column. */
export function arrowNumbers(marks: readonly MarkView[]): Map<string, number> {
  return new Map(marks.filter((m) => m.kind === "pil").map((m, i) => [m.id, i + 1]));
}

const FIELD_NAMES: Record<FieldView["kind"], string> = {
  oppgave: "oppgaven",
  utregning: "utregningen",
  elevarbeid: "arbeidet ditt",
  graf: "grafen",
  tabell: "tabellen",
  fortegnslinje: "fortegnslinja",
  tallinje: "tallinja",
  notat: "notatet",
};

/** What a target is, in words, for the screen reader. */
export function targetName(view: BoardView, path: string): string {
  const owner = ownerOf(view, path);
  if (!owner) return "noe på tavla";
  if (owner.kind === "field") return FIELD_NAMES[owner.field.kind];
  const line = `linje ${owner.number} i ${FIELD_NAMES[owner.field.kind]}`;
  if (path === owner.id) return line;
  const speech = owner.line.terms.find((t) => t.path === path)?.speech;
  return speech ? `«${speech}» i ${line}` : `et uttrykk i ${line}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const MARKED = { tusj: "er merket med tusj", ring: "er ringet inn", stryk: "er strøket over", understrek: "er streket under" } as const;

/** A mark as a sentence: the mark layer is only drawn, so this is what a screen reader gets. Empty for a lapp. */
export function describeMark(view: BoardView, mark: MarkView, arrow?: number): string {
  // A lapp is text on the board already.
  if (mark.kind === "lapp") return "";
  if (mark.kind === "pil") return `Pil${arrow ? ` ${arrow}` : ""} fra ${targetName(view, mark.from)} til ${targetName(view, mark.to)}.`;
  const wrong = mark.kind === "ring" && mark.byCode ? ": den holder ikke" : "";
  return `${capital(targetName(view, mark.target))} ${MARKED[mark.kind]}${wrong}.`;
}

/** A glow in words, said when it starts. */
export function describeHighlight(view: BoardView, h: { target: string; word?: string }): string {
  return h.word ? `Uthevet nå: ordet «${h.word}» i ${targetName(view, h.target)}.` : `Uthevet nå: ${targetName(view, h.target)}.`;
}

/** The marks' sentences by the line or field they are read with (an arrow with where it starts). */
export function markDescriptions(view: BoardView): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const arrows = arrowNumbers(view.marks);
  for (const mark of view.marks) {
    const text = describeMark(view, mark, arrows.get(mark.id));
    const owner = ownerOf(view, mark.kind === "pil" ? mark.from : mark.target);
    if (text && owner) out.set(owner.id, [...(out.get(owner.id) ?? []), text]);
  }
  return out;
}
