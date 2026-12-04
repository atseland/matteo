/**
 * The board as the server keeps it for one conversation: definitions (the Giac lines, the roles, the graph objects as
 * the tutor wrote them) and what the CAS found about them (checks, computed values). The drawn board (BoardView) is
 * derived from it with `boardView`, so a role bound later colours lines written earlier, and a run a mark quoted stays
 * a term. Everything here is plain JSON: it is stored in board_states.state. The fasit of a gap is kept apart, in
 * BoardSecrets (board_states.secrets), and never sent or described.
 */
import { casToLatex } from "@/lib/math/cas-latex";
import { addressLine, GAP_TEX, lineId } from "../terms";
import { parseRoles, type Role } from "../roles";
import { lineView, roleLegend, texLineView, type BoardView, type FieldView, type GraphObjectView, type LineView, type MarkView } from "../content";
import type { Action, BoardCounts } from "../lang";
import { curveFunctions } from "../curves";

export type Column = "venstre" | "høyre";

export type LineState = {
  /** The line in Giac, or null for a `tex` line. */
  source: string | null;
  tex?: string;
  /** The student's work only: a line read from the photo that couldn't be read, as read (the student fixes it). */
  raw?: string;
  role: LineView["role"];
  check: LineView["check"];
  domain?: LineView["domain"];
  rel?: LineView["rel"];
  fordi?: string;
  /** The gap's id, when the line has one, and the gap's instance (made with it, never reused). */
  gap?: string;
  gapKey?: string;
  /** The student's last answer in the gap that wasn't right (Giac), and what the CAS found: shown beside the gap. */
  attempt?: { source: string; check: "feil" | "uavklart" };
  /** Terms marks quoted in this line: stretches of a product or sum they name stay runs (terms of their own). */
  dels: string[];
  /**
   * A substitution code wrote (`innsetting`): the expression, where x went (Giac), and the case it found. Code's own
   * line: never a step the next line is checked against.
   */
  subst?: Substitution;
  /**
   * The CAS refutes this line of the student's against the one before, though the student is shown no verdict (code's
   * step for the lines of a message): the tutor is told it doesn't hold.
   */
  refuted?: true;
  /**
   * «mangler»: the line as drawn, with the empty box (Giac with □), what is missing, and the box's path. `filled`: what
   * was missing (Giac), once the gap in the field is answered right: the box shows it.
   */
  missing?: { kind: MissingKind; shown: string; path: string; filled?: string };
};

export type MissingKind = "faktor" | "ledd";
export const MISSING_LABEL: Record<MissingKind, string> = { faktor: "mangler en faktor", ledd: "mangler et ledd" };
export const MISSING_FILLED_LABEL: Record<MissingKind, string> = { faktor: "faktoren som manglet", ledd: "leddet som manglet" };

/** What substituting gave: the limit (`tall`), 0/0 or ∞/∞ (indeterminate), or a/0 with a ≠ 0 (no finite limit). */
/**
 * Code's substitution: the case it found, and the value substituting gave (`tall`, and `uavgjort` where the value is
 * not shown to be the limit: the one-sided limits differ from it or are unknown).
 */
export type Substitution = { expr: string; at: string; case: "tall" | "0/0" | "a/0" | "∞/∞" | "uendelig" | "uavgjort"; value?: string };

/** The line as code draws and addresses it: with the box of a «mangler», else as written. */
export const drawnSource = (l: LineState): string | null => l.missing?.shown ?? l.source;

/** Whether a line holds maths a later line is checked against (not a rule, a gap or code's substitution). */
export const isStepSource = (l: LineState): l is LineState & { source: string } => l.source !== null && l.role !== "regel" && !l.gap && !l.subst;

export type GraphObjectState = {
  /** The tutor's action, as validated: re-run when a parameter or a point moves. */
  def: Extract<Action, { type: GraphActionType }>;
  view: GraphObjectView;
};

export type GraphActionType = "funksjon" | "punkt" | "hull" | "linje" | "tangent" | "segment" | "vektor" | "område" | "intervall" | "asymptote" | "verdi";

export type FieldState =
  | { kind: "utregning"; id: string; column: Column; lines: LineState[] }
  | {
      kind: "elevarbeid";
      id: string;
      column: Column;
      lines: LineState[];
      source: "bilde" | "tekst";
      confirmed: boolean;
      /** The reading of a photo: its id (the id of the step that put it on the board), the only one that can be approved. */
      reading?: string;
    }
  | {
      kind: "graf";
      id: string;
      column: Column;
      x: [number, number];
      /** Null: code chooses the window from what is drawn. */
      y: [number, number] | null;
      parameters: { id: string; value: number; slider?: [number, number] }[];
      objects: GraphObjectState[];
    }
  /** Fields computed once (task, table, sign chart, number line, note): stored as drawn. */
  | { kind: "ferdig"; id: string; view: Exclude<FieldView, { kind: "utregning" | "elevarbeid" | "graf" }> };

/** `held`: a role code added, left out of the legend while it is the answer to an open gap (held.ts). */
export type RoleState = { name: string; expr: string; added: boolean; held?: boolean };

export type BoardState = {
  version: number;
  roles: RoleState[];
  fields: FieldState[];
  marks: MarkView[];
  /** For mark ids code gives. */
  counter: number;
  /**
   * The substitution made last (`innsetting`): its field, expression, point and side (0: both). Every limit gap is tied
   * to it while that field still holds it (activeSubstitution).
   */
  substitution?: { field: string; expr: string; at: string; direction: 0 | 1 | -1 };
};

/** The substitution a limit gap belongs to: the one made last, while its field still holds it. */
export function activeSubstitution(state: BoardState): NonNullable<BoardState["substitution"]> | null {
  const s = state.substitution;
  if (!s) return null;
  const field = state.fields.find((f) => f.id === s.field);
  const held = field && isLineField(field) && field.lines.some((l) => l.subst && l.subst.expr === s.expr && l.subst.at === s.at);
  return held ? s : null;
}

export type BoardSecrets = {
  /** `final`: the gap is the task's answer (the tutor's `svar`), so answering it right can finish the task. */
  gaps: Record<string, { fasit: string | null; line: string; field: string; answered?: boolean; key?: string; final?: boolean }>;
  /** What code found missing in a line («mangler»), by line id (Giac): shown in the box once the work is solved. */
  missing?: Record<string, string>;
};

export const emptyBoard = (): BoardState => ({ version: 0, roles: [], fields: [], marks: [], counter: 0 });
export const emptySecrets = (): BoardSecrets => ({ gaps: {} });

/** The roles as P1 reads them (slots by order of arrival). */
export function rolesOf(state: Pick<BoardState, "roles">): Role[] {
  if (!state.roles.length) return [];
  return parseRoles(Object.fromEntries(state.roles.map((r) => [r.name, r.expr]))).roles.map((r) => ({
    ...r,
    added: state.roles.find((s) => s.name === r.name)?.added ?? false,
  }));
}

export const isLineField = (f: FieldState): f is Extract<FieldState, { kind: "utregning" | "elevarbeid" }> =>
  f.kind === "utregning" || f.kind === "elevarbeid";

/** The line fields' lines as drawn, addressed with the board's roles and the runs marks quoted. */
export function lineViews(field: Extract<FieldState, { kind: "utregning" | "elevarbeid" }>, roles: readonly Role[]): LineView[] {
  return field.lines.map((l, i) => {
    const id = lineId(field.id, i + 1);
    const extra = {
      role: l.role,
      ...(l.domain ? { domain: l.domain } : {}),
      ...(l.rel ? { rel: l.rel } : {}),
      ...(l.fordi ? { fordi: l.fordi } : {}),
      ...(l.gap ? { gap: l.gap } : {}),
      ...(l.gap && l.gapKey ? { gapKey: l.gapKey } : {}),
      ...(l.gap && l.attempt ? { attempt: { latex: casToLatex(l.attempt.source) ?? "\\text{…}", check: l.attempt.check } } : {}),
      ...(l.missing
        ? {
            missing: {
              kind: l.missing.kind,
              label: (l.missing.filled ? MISSING_FILLED_LABEL : MISSING_LABEL)[l.missing.kind],
              path: l.missing.path,
              ...(l.missing.filled ? { filled: true as const } : {}),
            },
          }
        : {}),
    };
    if (l.source === null) return { ...texLineView(id, l.tex ?? "", extra), ...(l.raw !== undefined ? { source: l.raw } : {}) };
    const addressed = addressLine(id, drawnSource(l)!, { roles, dels: l.dels, gap: Boolean(l.gap || l.missing) });
    // Every stored line was addressed when it was written; this is only a guard against a library change.
    if (!addressed.ok) return texLineView(id, "\\text{…}", extra);
    // The source is the line as written (what the student corrects), also where a box is drawn in it.
    const view = { ...lineView(addressed.line, { ...extra, check: l.check }), source: l.source };
    // A box filled in holds what was missing, still as the box's term.
    const filled = l.missing?.filled ? casToLatex(l.missing.filled) : null;
    if (!filled) return view;
    const fill = (tex: string) => tex.replace(GAP_TEX, `{${filled}}`);
    return { ...view, align: { lhs: view.align.lhs === null ? null : fill(view.align.lhs), rest: fill(view.align.rest) } };
  });
}

export function fieldView(field: FieldState, roles: readonly Role[]): FieldView {
  switch (field.kind) {
    case "utregning":
      return { kind: "utregning", id: field.id, column: field.column, lines: lineViews(field, roles) };
    case "elevarbeid":
      return {
        kind: "elevarbeid",
        id: field.id,
        column: field.column,
        lines: lineViews(field, roles),
        source: field.source,
        confirmed: field.confirmed,
        ...(field.reading ? { reading: field.reading } : {}),
      };
    case "graf":
      return {
        kind: "graf",
        id: field.id,
        column: field.column,
        x: field.x,
        y: field.y ?? autoWindow(field),
        parameters: field.parameters.map((p) => ({ id: p.id, value: p.value, ...(p.slider ? { slider: p.slider } : {}) })),
        objects: field.objects.map((o) => o.view),
      };
    case "ferdig":
      return field.view;
  }
}

/** The board as the client draws it. */
export function boardView(state: BoardState): BoardView {
  const roles = rolesOf(state);
  return {
    fields: state.fields.map((f) => fieldView(f, roles)),
    marks: state.marks,
    // A role held back while it answers an open gap is not shown (held.ts).
    legend: roleLegend(roles.filter((r) => !state.roles.some((s) => s.name === r.name && s.held))),
  };
}

/** What the board holds, for the limits on what an action may add (lang.ts). */
export function boardCounts(state: BoardState): BoardCounts {
  const graphs = state.fields.filter((f): f is Extract<FieldState, { kind: "graf" }> => f.kind === "graf");
  return {
    fields: state.fields.length,
    lines: Object.fromEntries(state.fields.filter(isLineField).map((f) => [f.id, f.lines.length])),
    marks: state.marks.length,
    arrows: state.marks.filter((m) => m.kind === "pil").length,
    graphObjects: graphs.reduce((n, g) => n + g.objects.length, 0),
    functions: graphs.reduce((n, g) => n + g.objects.filter((o) => o.view.kind === "kurve").length, 0),
  };
}

/** The graph's functions, closed, for sampling: f(x) with the graph's parameters, read as the board draws them. */
export function graphFunctions(graph: Extract<FieldState, { kind: "graf" }>): Record<string, (v: number) => number> {
  return curveFunctions(
    graph.objects.map((o) => o.view),
    Object.fromEntries(graph.parameters.map((p) => [p.id, p.value]))
  );
}

/** A y window that shows the curves and points: the middle 90 % of the sampled values, with a margin. */
export function autoWindow(graph: Extract<FieldState, { kind: "graf" }>): [number, number] {
  const values: number[] = [];
  const fns = graphFunctions(graph);
  const [a, b] = graph.x;
  for (const f of Object.values(fns)) {
    for (let i = 0; i <= 120; i++) {
      const v = f(a + ((b - a) * i) / 120);
      if (Number.isFinite(v)) values.push(v);
    }
  }
  for (const o of graph.objects) {
    const v = o.view;
    if (v.kind === "punkt" || v.kind === "hull") values.push(v.y);
    if (v.kind === "linje" || v.kind === "tangent") values.push(v.through[1]);
    if (v.kind === "segment" || v.kind === "vektor") values.push(v.from[1], v.to[1]);
    if (v.kind === "asymptote" && v.y !== undefined) values.push(v.y);
  }
  if (!values.length) return [-5, 5];
  values.sort((p, q) => p - q);
  const lo = values[Math.floor(values.length * 0.05)];
  const hi = values[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)];
  const low = Math.min(lo, 0);
  const high = Math.max(hi, 0);
  const span = Math.max(high - low, 1);
  return [round(low - span * 0.12), round(high + span * 0.12)];
}

const round = (v: number) => Number(v.toPrecision(3));

/** A number as LaTeX the way a Norwegian textbook writes it: 3{,}9, −0{,}25. */
export function numberLatex(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? "\\infty" : v < 0 ? "-\\infty" : "\\text{udefinert}";
  const s = String(Number(v.toPrecision(6)));
  if (/e/i.test(s)) return casToLatex(s) ?? s;
  return s.replace(".", "{,}");
}
