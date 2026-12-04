/**
 * The executor: one "virtual tool" per board action, as a pi tool is (a name, a schema in lang.ts, and `execute`). The
 * line reader (and later a streamed `tavle` call) calls `executeStep` for each step the tutor writes. A step is
 * applied whole or not at all: on a copy of the board, action by action, each validated with the engine core (P1) and
 * computed with the CAS. A step fails at the first problem, with a Norwegian message for the correction round
 * (candidates included where the core gives them):
 *
 * - the tutor's own steps (`utregning` lines with the role `steg`, and a gap's fasit put in its line) are checked
 *   with the CAS in parallel; `feil` refuses the step, `uavklart` shows the line without ✓;
 * - the student's lines (`elevarbeid`) are checked the same way, and code rings the first one that doesn't hold;
 * - marks quote terms (`e.2[2*x*e^x]`), which must stand in the line;
 * - the guard: no text may give away an open gap's answer, buttons and notes show no CAS syntax, and no sentence may
 *   call the student's work right where code found a line that doesn't hold.
 */
import { randomUUID } from "node:crypto";
import { casToLatex } from "@/lib/math/cas-latex";
import { casList, giac, parseList, type Cas, type CasText } from "../cas";
import { checkHole, checkStep, definedAtPoint, definitions, isLimit, limitValue, missingPart, oneSidedLimits, realAround, simplifiesEqual, type StepCheck } from "../check";
import { curveFunctions, drawable } from "../curves";
import { boardViewSchema, objectPath, TARGET_PATH, type BoardView, type FieldView, type GraphObjectView, type MarkView } from "../content";
import { CONSTANTS, GAP, GAP_NAME, MATH_FUNCTIONS, NOTATION_COMMANDS, freeNames, numberNode, parseExpr, parseLine, replaceVariable, toCas, toGiac, VARIABLE, walk, type CasNode } from "../expr";
import { casSyntaxProblem, revealsAnswer, texProblem } from "../guard";
import { answerProblem, limitProblem, parseAddress, type Action, type Step } from "../lang";
import { completeRoles, parseRoles, roleSlot, slotForMath, type Role, type RoleSlot } from "../roles";
import { applyOps, diffViews, type BoardOp, type BoardStep } from "../stream";
import { isPendingSheet } from "../sheet";
import { addressLine, findDel, lineId, nodeAt, plainLatex } from "../terms";
import { OVER_BUDGET, type CasBudget } from "./budget";
import { claimProblem, unsupportedClaim } from "./claims";
import { answeringRoles, heldNames, holdBackRoles } from "./held";
import {
  analyseSigns,
  cellValue,
  decimalLatex,
  numberValue,
  parseScoped,
  plain,
  signAt,
  slopeAt,
  valueAt,
  valueLatex,
  type Scope,
} from "./numbers";
import {
  boardCounts,
  boardView,
  drawnSource,
  isLineField,
  isStepSource,
  activeSubstitution,
  rolesOf,
  type BoardSecrets,
  type BoardState,
  type Column,
  type FieldState,
  type GraphObjectState,
  type LineState,
  type Substitution,
} from "./state";

type GraphField = Extract<FieldState, { kind: "graf" }>;
type Entrance = NonNullable<Extract<Action, { type: "utregning" }>["inn"]>;

/**
 * Why a step was refused, as a fixed code: what the logs may say (the message can quote the student's maths and goes
 * only to the tutor).
 */
export type RefusalCode = "format" | "json" | "regel" | "handling" | "tekst" | "lekk" | "påstand" | "budsjett" | "intern" | "lagring" | "lengde";

export type StepOutcome =
  /** `stop`: the heading of a «Neste» stop before the next step (after a substitution that gives 0/0 or ∞/∞). */
  | { ok: true; state: BoardState; secrets: BoardSecrets; view: BoardView; part: BoardStep; stop?: string }
  /** `at`: the action of the step that failed (code «handling»), so the ones before it can still be shown. */
  | { ok: false; code: RefusalCode; message: string; at?: number };

export type ExecuteOptions = {
  /** The steps of this answer already shown (for the rules over the whole answer). */
  earlier: readonly Step[];
  /** The step's number in the answer. */
  n: number;
  /** The answer's CAS budget: a batch (a table) is reserved before it is scheduled. */
  budget?: CasBudget;
  /**
   * When the step is a part of a step shown action by action: the model's step as far as it is shown with this part
   * (for the rules over the whole answer), and how many of its actions came before this part (so a message names the
   * action as the model numbered it).
   */
  whole?: Step;
  offset?: number;
  /**
   * Texts the answer has shown before this step (on the board, also what was erased since, and in the chat): a gap the
   * step makes must not give its answer away in any of them.
   */
  shownTexts?: readonly string[];
  /** The gap the student answered right with the message this answer replies to: «Riktig!» about it stands. */
  rightGap?: string;
};

const COLUMN: Record<string, Column> = { venstre: "venstre", høyre: "høyre", under: "venstre" };
const RESERVED = new Set([VARIABLE, ...CONSTANTS]);

/** Runs a step on a copy of the board. The board passed in is never changed. */
export async function executeStep(state: BoardState, secrets: BoardSecrets, step: Step, cas: Cas, options: ExecuteOptions): Promise<StepOutcome> {
  const rules = answerProblem([...options.earlier, options.whole ?? step]);
  if (rules) return { ok: false, code: "regel", message: rules };
  const before = boardView(state);
  const run = new StepRun(structuredClone(state), structuredClone(secrets), cas, options.budget);
  for (const [i, action] of step.gjør.entries()) {
    const problem = await run.act(action);
    if (problem) {
      // Out of budget, the action failed for want of CAS calls, whatever it says.
      const message = `gjør[${i + (options.offset ?? 0)}] (${action.type}): ${problem}`;
      if (options.budget && options.budget.remaining() === 0) return { ok: false, code: "budsjett", message };
      return { ok: false, code: "handling", message, at: i };
    }
  }

  // The derivatives code added are held back from the legend until the turn ends with no gap open (held.ts). One the
  // student has already seen can't be a gap's answer; one never shown can.
  holdBackRoles(run.state, run.secrets, state.roles);
  const held = heldNames(run.state);
  const shownBefore = new Set(state.roles.filter((r) => !r.held).map((r) => r.name));
  const answering = shownBefore.size ? await answeringRoles(run.state, run.secrets, cas) : new Set<string>();
  const seen = run.state.roles.find((r) => answering.has(r.name) && shownBefore.has(r.name));
  if (seen) {
    return { ok: false, code: "lekk", message: `luka spør etter ${seen.name}, som alt står i forklaringen under tavla; la luka spørre etter hele linja` };
  }

  run.state.version = state.version + 1;
  const view = boardView(run.state);
  const valid = boardViewSchema.safeParse(view);
  if (!valid.success) {
    console.error("[tavla] the board code built does not validate");
    return { ok: false, code: "intern", message: "koden kunne ikke tegne steget (prøv en enklere variant)" };
  }
  const ops: BoardOp[] = diffViews(before, view).map((op) => {
    const enter = op.op === "felt" ? run.entrancesFor(op.field.id, op.field) : op.op === "merke" ? run.entrancesFor(op.mark.id) : undefined;
    return enter && (op.op === "felt" || op.op === "merke") ? { ...op, enter } : op;
  });
  // What the client rebuilds from the step must be the stored board, exactly.
  if (JSON.stringify(applyOps(before, ops)) !== JSON.stringify(view)) {
    console.error("[tavla] the step's operations do not rebuild the board");
    return { ok: false, code: "intern", message: "koden kunne ikke tegne steget (prøv en enklere variant)" };
  }

  // Every text the step shows anew (and, when it makes a gap, everything on the board) is guarded. A gap is new by its
  // instance, so one made anew under the id of a gap it replaced is guarded too.
  const newGap = newGapIn(secrets, run.secrets);
  const shown = newGap ? diffViews({ fields: [], marks: [], legend: [] }, view) : ops;
  const textProblem = await run.guardTexts(step, [...exposedTexts(shown, run.state), ...(newGap ? (options.shownTexts ?? []) : [])], options.rightGap !== undefined);
  if (textProblem) return { ok: false, ...textProblem };
  const roles = rolesOf(run.state).filter((r) => !held.has(r.name));
  const part: BoardStep = {
    version: run.state.version,
    n: options.n,
    ...(step.overskrift ? { overskrift: step.overskrift } : {}),
    si: step.si,
    colours: chatColours(step.si, roles),
    ...(step.valg ? { valg: step.valg } : {}),
    ops: [...ops, ...run.effects],
  };
  return { ok: true, state: run.state, secrets: run.secrets, view, part, ...(run.stop ? { stop: run.stop } : {}) };
}

/** Whether the secrets after a step hold a gap that wasn't there before: by its instance (`key`), not its id. */
export function newGapIn(before: BoardSecrets, after: BoardSecrets): boolean {
  const had = new Set(Object.entries(before.gaps).map(([id, g]) => g.key ?? `id:${id}`));
  return Object.entries(after.gaps).some(([id, g]) => !had.has(g.key ?? `id:${id}`));
}

/** Each piece of maths in a sentence that names a role, with the role's slot: the chat colours it as the board does. */
export function chatColours(text: string, roles: readonly Role[]): BoardStep["colours"] {
  if (!roles.length) return [];
  const out: BoardStep["colours"] = [];
  for (const m of text.matchAll(/\$([^$]{1,200})\$/g)) {
    const slot = slotForMath(m[1], roles);
    if (slot && !out.some((c) => c.math === m[1])) out.push({ math: m[1], slot });
  }
  return out.slice(0, 12);
}

/** Whether an action names the field `id` or anything in it (a line, a term, a mark's end). */
function touches(a: Action, id: string): boolean {
  const named = (v: unknown): boolean =>
    typeof v === "string"
      ? v === id || v.startsWith(`${id}.`) || v.startsWith(`${id}[`)
      : Array.isArray(v)
        ? v.some(named)
        : typeof v === "object" && v !== null && Object.values(v).some(named);
  return Object.entries(a).some(([key, v]) => key !== "type" && named(v));
}

/** The numbers a graph shows or reads aloud (a point's coordinates, a line's slope, an interval's ends, a slider). */
function graphNumbers(f: Extract<FieldView, { kind: "graf" }>): number[] {
  const out: number[] = f.parameters.map((p) => p.value);
  for (const o of f.objects) {
    switch (o.kind) {
      case "punkt":
        out.push(o.x, o.y);
        break;
      // A hole's height is never written.
      case "hull":
        out.push(o.x);
        break;
      case "linje":
      case "tangent":
        out.push(...o.through, ...(o.slope === null ? [] : [o.slope]));
        break;
      case "segment":
      case "vektor":
        out.push(...o.from, ...o.to);
        break;
      case "område":
      case "intervall":
        out.push(o.from, o.to);
        break;
      case "asymptote":
        if (o.x !== undefined) out.push(o.x);
        if (o.y !== undefined) out.push(o.y);
        break;
    }
  }
  return out.filter(Number.isFinite);
}

/** A number as maths the guard reads: exact, and as the board rounds it (six or four figures, two decimals). */
function shownNumbers(v: number): string[] {
  // Plain decimals (never 1e-7, which would read as the numbers 1 and 7).
  const written = (n: number) => (Math.abs(n) < 1e-9 ? "0" : n.toFixed(12).replace(/\.?0+$/, ""));
  const forms = [v, Number(v.toPrecision(6)), Number(v.toPrecision(4)), Number(v.toFixed(2))].map(written);
  return [...new Set(forms)].map((n) => `$${n}$`);
}

/**
 * The texts a set of operations shows: notes, task text, mark texts, margin notes, the tutor's tex lines, computed
 * values, the teacher's derived lines (not the student's work, the given or the rules), and the roles' expressions.
 */
export function exposedTexts(ops: readonly BoardOp[], state: Pick<BoardState, "roles">): string[] {
  const out: string[] = [];
  const math = (latex: string) => `$${plainLatex(latex)}$`;
  const sides = (source: string) => {
    const parsed = parseLine(source);
    if (!parsed.ok) return;
    const n = parsed.line.node;
    for (const side of n.t === "rel" ? n.xs : [n]) out.push(toGiac(side));
  };
  for (const op of ops) {
    if (op.op === "felt") {
      const f = op.field;
      switch (f.kind) {
        case "oppgave":
        case "notat":
          out.push(f.text);
          break;
        case "utregning":
        case "elevarbeid":
          for (const l of f.lines) {
            if (l.fordi) out.push(l.fordi);
            if (l.kind === "tex") out.push(math(l.align.rest));
            else if (f.kind === "utregning" && l.role === "steg" && !l.gap) sides(l.source);
          }
          break;
        case "graf":
          for (const o of f.objects) {
            if (o.kind === "kurve") out.push(math(o.label), o.giac);
            if (o.kind === "verdi") out.push(math(o.name), math(o.value));
            if (o.kind === "intervall" && o.text) out.push(o.text);
          }
          // The numbers the graph and the pointing read aloud: coordinates, slopes, ends and the sliders' values.
          out.push(...graphNumbers(f).flatMap(shownNumbers));
          break;
        case "tabell":
          out.push(...f.header.map(math), ...f.rows.flatMap((r) => [math(r.x), ...r.cells.map(math)]));
          break;
        case "fortegnslinje":
          out.push(...f.points.map(math), ...f.rows.map((r) => math(r.label)));
          break;
        case "tallinje":
          out.push(...f.points.map((p) => math(p.label)));
          break;
      }
    } else if (op.op === "merke" && "text" in op.mark && op.mark.text) out.push(op.mark.text);
    else if (op.op === "forklaring") {
      for (const texts of legendTexts([op], state).values()) out.push(...texts);
    }
    else if (op.op === "uthev" && op.text) out.push(op.text);
  }
  return out.filter(Boolean);
}

/** Giac text (a constant or an expression in x) as text for the CAS, or null when it doesn't read. */
function casOf(text: string): CasText | null {
  const n = parseExpr(text);
  const c = n.ok ? toCas(n.node) : null;
  return c?.ok ? c.text : null;
}

/** What the legend shows of each role, by its name: its expression and the entry as drawn. */
function legendTexts(ops: readonly BoardOp[], state: Pick<BoardState, "roles">): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const op of ops) {
    if (op.op !== "forklaring") continue;
    for (const e of op.legend) {
      const expr = state.roles.find((r) => r.name === e.name)?.expr;
      out.set(e.name, [...(expr ? [expr] : []), `$${plainLatex(e.latex)}$`]);
    }
  }
  return out;
}

/**
 * Whether a line is a rule template: it holds a symbol other than x (u, v′, a) or a function nothing defines (f(x)
 * in a rule). A function the calculation defined earlier (f(x) = (x+1)²) is not a symbol: a line with it is a claim
 * about x, and is checked.
 */
function isTemplate(n: CasNode, defined: ReadonlySet<string>): boolean {
  for (const m of walk(n)) {
    if (m.t === "sym" && m.name !== VARIABLE && !CONSTANTS.has(m.name)) return true;
    if (m.t === "call" && !MATH_FUNCTIONS.has(m.name) && !NOTATION_COMMANDS.has(m.name) && !defined.has(m.name)) return true;
  }
  return false;
}

class StepRun {
  readonly effects: BoardOp[] = [];
  /** The heading of a «Neste» stop the step asks for before the next step. */
  stop?: string;
  private readonly entrances = new Map<string, Entrance>();
  /** Texts the tutor wrote on the board in this step (notes, marks, buttons): guarded with the sentence. */
  private readonly texts: string[] = [];

  constructor(
    public state: BoardState,
    public secrets: BoardSecrets,
    private readonly cas: Cas,
    private readonly budget?: CasBudget
  ) {}

  private get roles(): Role[] {
    return rolesOf(this.state);
  }

  private get names(): Set<string> {
    return new Set(this.roles.map((r) => r.family));
  }

  entrancesFor(id: string, field?: { kind: string; lines?: { id: string }[]; objects?: { id: string }[] }) {
    const out: Record<string, Entrance> = {};
    const own = this.entrances.get(id);
    if (own) out[id] = own;
    for (const l of field?.lines ?? []) {
      const e = this.entrances.get(l.id);
      if (e) out[l.id] = e;
    }
    for (const o of field?.objects ?? []) {
      const e = this.entrances.get(`${id}.${o.id}`);
      if (e) out[`${id}.${o.id}`] = e;
    }
    return Object.keys(out).length ? out : undefined;
  }

  private field(id: string) {
    return this.state.fields.find((f) => f.id === id);
  }

  private takenBy(id: string): string | null {
    if (this.field(id)) return "et felt";
    if (this.state.marks.some((m) => m.id === id)) return "et merke";
    if (this.secrets.gaps[id]) return "en luke";
    for (const g of this.graphs()) if (g.objects.some((o) => o.view.id === id)) return "et objekt i grafen";
    return null;
  }

  private graphs(): GraphField[] {
    return this.state.fields.filter((f): f is GraphField => f.kind === "graf");
  }

  /** Puts a field on the board: in place of the one with the same id, or last. */
  private place(field: FieldState) {
    const i = this.state.fields.findIndex((f) => f.id === field.id);
    if (i >= 0) this.state.fields[i] = field;
    else this.state.fields.push(field);
  }

  /** Marks and gaps on a field that is replaced or removed go with it (its lines' paths no longer mean the same). */
  private dropOn(id: string) {
    const on = (p: string) => p === id || p.startsWith(`${id}.`);
    this.state.marks = this.state.marks.filter((m) => !(m.kind === "pil" ? [m.from, m.to] : [m.target]).some(on));
    for (const [gap, g] of Object.entries(this.secrets.gaps)) if (g.field === id) delete this.secrets.gaps[gap];
  }

  async act(a: Action): Promise<string | null> {
    // The sheet from a photo the student hasn't approved: nothing may touch it (or clear it) before the student answers.
    const pending = this.state.fields.find(isPendingSheet)?.id;
    if (pending && (a.type === "tøm" || touches(a, pending))) {
      return `${pending} er arket eleven tok bilde av, og eleven har ikke godkjent avlesningen ennå: ikke pek på, merk, erstatt eller fjern det før eleven har svart`;
    }
    const existing = "id" in a && a.id && a.type !== "luke" ? this.field(a.id) : undefined;
    const limit = limitProblem(boardCounts(this.state), a, Boolean(existing));
    if (limit) return limit;
    switch (a.type) {
      case "oppgave":
        if (existing && existing.kind !== "ferdig") return `id-en ${a.id} er alt brukt av et felt av en annen type`;
        this.dropOn(a.id);
        this.place({ kind: "ferdig", id: a.id, view: { kind: "oppgave", id: a.id, column: "venstre", text: a.tekst } });
        this.enter(a.id, a.inn);
        return null;
      case "utregning":
      case "elevarbeid":
        return this.lineField(a, existing);
      case "graf":
        return this.graph(a, existing);
      case "tabell":
        return this.table(a, existing);
      case "fortegnslinje":
        return this.signChart(a, existing);
      case "tallinje":
        return this.numberLine(a, existing);
      case "notat":
        return this.note(a, existing);
      case "innsetting":
        return this.substitute(a, existing);
      case "roller":
        return this.bindRoles(a.sett);
      case "parameter": {
        const g = this.ensureGraph();
        if (typeof g === "string") return g;
        if (RESERVED.has(a.id)) return `«${a.id}» kan ikke være navnet på en parameter`;
        if (a.glider && !(a.glider[0] <= a.verdi && a.verdi <= a.glider[1])) return "verdien må ligge i glideren";
        const i = g.parameters.findIndex((p) => p.id === a.id);
        const p = { id: a.id, value: a.verdi, ...(a.glider ? { slider: a.glider } : {}) };
        if (i >= 0) g.parameters[i] = p;
        else g.parameters.push(p);
        return this.recompute(g);
      }
      case "funksjon":
      case "punkt":
      case "hull":
      case "linje":
      case "tangent":
      case "segment":
      case "vektor":
      case "område":
      case "intervall":
      case "asymptote":
      case "verdi":
        return this.graphObject(a);
      case "tusj":
      case "ring":
      case "stryk":
      case "understrek":
      case "lapp":
      case "pil":
        return this.mark(a);
      case "luke":
        return this.gap(a);
      case "mangler":
        return this.missing(a);
      case "uthev": {
        const target = this.resolve(a.mål, false);
        if (typeof target !== "string") return target.error;
        if (a.tekst) this.texts.push(a.tekst);
        this.effects.push({ op: "uthev", target, ...(a.tekst ? { text: a.tekst } : {}) });
        return null;
      }
      case "animer":
        return this.animate(a);
      case "flytt":
        return this.move(a);
      case "vent":
        this.effects.push({ op: "vent", seconds: a.sekunder });
        return null;
      case "fjern":
        return this.remove(a.id);
      case "tøm":
        this.state = { ...this.state, roles: [], fields: [], marks: [] };
        this.secrets = { gaps: {} };
        return null;
    }
  }

  private enter(id: string, inn: Entrance | undefined) {
    if (inn) this.entrances.set(id, inn);
  }

  // --- worked maths and the student's work ------------------------------------------------------------------------

  private async lineField(a: Extract<Action, { type: "utregning" | "elevarbeid" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && existing.kind !== a.type) return `id-en ${a.id} er alt brukt av et felt av en annen type (bruk en ny id)`;
    // The sheet read from the student's photo is the student's own, as the student approved it: only marks go on it.
    if (existing?.kind === "elevarbeid" && existing.source === "bilde") return `${a.id} er arket eleven tok bilde av; pek på linjene i stedet for å skrive det på nytt`;
    const roles = this.roles;
    const names = this.names;
    const student = a.type === "elevarbeid";
    const lines: LineState[] = [];
    const known = this.knownGiac();
    for (const [i, raw] of a.linjer.entries()) {
      const l = typeof raw === "string" ? { uttrykk: raw } : raw;
      const id = lineId(a.id, i + 1);
      if ("tex" in l && l.tex !== undefined) {
        if (student) return `linjer[${i}]: elevens linjer skrives i Giac-syntaks`;
        const problem = texProblem(l.tex, known);
        if (problem) return `linjer[${i}]: ${problem}`;
        lines.push({ source: null, tex: l.tex, role: l.rolle ?? "regel", check: null, dels: [], ...(l.rel ? { rel: l.rel } : {}), ...(l.fordi ? { fordi: l.fordi } : {}) });
        continue;
      }
      const source = l.uttrykk!;
      const addressed = addressLine(id, source, { roles });
      if (!addressed.ok) return `linjer[${i}]: ${addressed.message}`;
      // «Given» is the first line only: every later line of a calculation is checked, whatever role it claims.
      const claimed = l.rolle ?? (i === 0 ? "gitt" : "steg");
      const role = student ? "elev" : claimed === "gitt" && i > 0 ? "steg" : claimed;
      const earlier = lines.filter((x) => x.source !== null && x.role !== "regel").map((x) => x.source!);
      if (role === "regel" && !isTemplate(addressed.line.node, new Set(definitions(earlier, this.names).keys()))) {
        // A «rule» without symbols is a claim about x: it is checked as an identity.
        const n = addressed.line.node;
        if (n.t !== "rel" || n.xs.length !== 2 || !(n.ops[0] === "=" || n.ops[0] === "==")) {
          return `linjer[${i}]: en regel uten symboler (u, v, a, f …) må være en likhet koden kan sjekke`;
        }
      }
      lines.push({ source, role, check: null, dels: [], ...(l.rel ? { rel: l.rel } : {}), ...(l.fordi ? { fordi: l.fordi } : {}) });
      if (l.fordi) this.texts.push(l.fordi);
    }

    // Each line that is a step is checked against the line before it that holds maths (not a rule), all at once.
    const sources = lines.map((l) => (l.source !== null && l.role !== "regel" ? l.source : null));
    const checks = await Promise.all(
      lines.map(async (l, i): Promise<StepCheck | null> => {
        if (l.source !== null && l.role === "regel") {
          const parsed = parseLine(l.source, { names });
          const n = parsed.ok ? parsed.line.node : null;
          const defs = definitions(sources.slice(0, i).filter((x): x is string => x !== null), names);
          if (!n || isTemplate(n, new Set(defs.keys())) || n.t !== "rel") return null;
          return checkStep(toGiac(n.xs[0]), toGiac(n.xs[1]), this.cas, { names, roles, defs });
        }
        if (l.source === null || !(l.role === "steg" || (l.role === "elev" && i > 0))) return null;
        const before = sources.slice(0, i).filter((s): s is string => s !== null);
        const prev = before.at(-1) ?? null;
        return checkStep(prev, l.source, this.cas, { defs: definitions(before, names), names, roles });
      })
    );
    let firstWrong = -1;
    for (const [i, c] of checks.entries()) {
      if (!c) continue;
      if (c.status === "feil" && !student) return `linje ${i + 1} («${lines[i].source}») holder ikke: ${c.detail}. Skriv et steg som holder, eller del det opp`;
      if (c.status === "feil" && firstWrong < 0) firstWrong = i;
      lines[i].check = c.status;
      if (c.domain) lines[i].domain = c.domain;
    }

    this.dropOn(a.id);
    const column = COLUMN[a.plass ?? ""] ?? "venstre";
    if (student) {
      this.place({ kind: "elevarbeid", id: a.id, column, lines, source: "tekst", confirmed: true });
      if (firstWrong >= 0) {
        // Code, not the tutor, rings the first line that doesn't hold.
        this.state.marks.push({ kind: "ring", id: `kode-${a.id}`, target: lineId(a.id, firstWrong + 1), byCode: true });
      }
    } else {
      this.place({ kind: "utregning", id: a.id, column, lines });
    }
    this.enter(a.id, a.inn);
    return null;
  }

  /** Giac the board holds (lines, roles, graph expressions): numbers in a `tex` line must stand in it. */
  private knownGiac(): string[] {
    const out = this.state.roles.map((r) => r.expr);
    for (const f of this.state.fields) {
      if (isLineField(f)) for (const l of f.lines) if (l.source) out.push(l.source);
      if (f.kind === "graf") for (const o of f.objects) if (o.view.kind === "kurve") out.push(o.view.giac);
    }
    return out;
  }

  private async bindRoles(sett: Record<string, string>): Promise<string | null> {
    // The tutor's roles so far, then the new ones (a name given again is rebound); code completes the derivatives anew.
    const merged: Record<string, string> = {};
    for (const r of this.state.roles) if (!r.added) merged[r.name] = r.expr;
    for (const [name, expr] of Object.entries(sett)) merged[name.replace(/[′’]/g, "'").trim()] = expr;
    const parsed = parseRoles(merged);
    if (parsed.problems.length) return parsed.problems.join("; ");
    const twice = await this.namedTwice(parsed.roles, new Set(Object.keys(sett).map((n) => n.replace(/[′’]/g, "'").trim())));
    if (twice) return twice;
    const done = await completeRoles(parsed.roles, this.cas);
    if (done.problems.length) return done.problems.join("; ");
    this.state.roles = done.roles.map((r) => ({ name: r.name, expr: r.expr, added: r.added }));
    // Every line must still read with the roles (a role name can't be a letter a line already uses another way).
    for (const f of this.state.fields.filter(isLineField)) {
      for (const [i, l] of f.lines.entries()) {
        if (l.source === null) continue;
        const again = addressLine(lineId(f.id, i + 1), drawnSource(l)!, { roles: done.roles, dels: l.dels, gap: Boolean(l.gap || l.missing) });
        if (!again.ok) return `${lineId(f.id, i + 1)} kan ikke leses med disse rollene: ${again.message}`;
      }
    }
    return null;
  }

  /**
   * One expression has one role: a name given now (`given`) for an expression another role already has, by the CAS, is
   * refused (the board would call the core both «indre» and u). Only the tutor's own roles in x are compared, not
   * derivatives (v′ = v for eˣ) or roles written with other roles' names.
   */
  private async namedTwice(roles: readonly Role[], given: ReadonlySet<string>): Promise<string | null> {
    const plain = roles.filter((r) => !r.derived && [...freeNames(r.node)].every((n) => n === VARIABLE));
    for (const [j, r] of plain.entries()) {
      if (!given.has(r.name)) continue;
      // The roles bound before first, then the ones given before it in this action.
      const others = [...plain.filter((o) => !given.has(o.name)), ...plain.slice(0, j).filter((o) => given.has(o.name))];
      for (const other of others) {
        if (await simplifiesEqual(other.node, r.node, this.cas)) {
          return `${r.name} = ${r.expr} har alt rollen ${other.name}: bruk ${other.name}, ikke et nytt navn for det samme uttrykket`;
        }
      }
    }
    return null;
  }

  // --- gaps -------------------------------------------------------------------------------------------------------

  private async gap(a: Extract<Action, { type: "luke" }>): Promise<string | null> {
    const field = this.field(a.i);
    if (!field || !isLineField(field)) return `luka må stå i en utregning eller i elevarbeidet; «${a.i}» er ${field ? "et annet felt" : "ikke på tavla"}`;
    const taken = this.takenBy(a.id);
    if (taken) return `id-en ${a.id} er alt brukt av ${taken}`;
    const id = lineId(field.id, field.lines.length + 1);
    const roles = this.roles;
    const names = this.names;
    const addressed = addressLine(id, a.uttrykk, { roles, gap: true });
    if (!addressed.ok) return addressed.message;
    let fasit: string | null = null;
    let given = a.fasit;
    // lim f = □ belongs to the substitution on the board, whatever fasit the tutor gives.
    const n = addressed.line.node;
    const isGap = (m: CasNode) => m.t === "sym" && m.name === GAP_NAME;
    const limitGap = n.t === "rel" && n.xs.length === 2 ? n.xs.find((x, i) => isLimit(x) && isGap(n.xs[1 - i])) : undefined;
    if (limitGap) {
      const off = await this.offSubstitution(limitGap);
      if (off) return off;
    }
    if (given === undefined) {
      // lim f = □: code computes the fasit with the CAS (the tutor writes no number).
      if (limitGap) {
        const limit = await limitValue(limitGap, this.cas, { names, roles });
        if (!limit.ok) return `${limit.message}: en grenseverdi som ikke er et endelig tall, kan ikke være svaret i en luke`;
        given = limit.value;
      }
    }
    // Without a fasit code grades an answer against the line before it, and in the student's work that line may be the
    // wrong one: such a gap could never be answered right.
    if (given === undefined && field.kind === "elevarbeid") return "en luke i elevarbeidet trenger fasit (uttrykket som hører i luka), ellers kan koden ikke sjekke svaret";
    if (given !== undefined) {
      const parsed = parseExpr(given, { names });
      if (!parsed.ok) return `fasit: ${parsed.message}`;
      fasit = toGiac(parsed.node);
      // The teacher's step is the line with the fasit in the gap: it must hold, like any other step.
      const filled = a.uttrykk.replace(GAP, `(${given})`);
      const before = field.lines.filter(isStepSource).map((l) => l.source);
      // In the student's work the line before may be the wrong one; the gap is checked on its own there.
      const prev = field.kind === "utregning" ? (before.at(-1) ?? null) : null;
      const check = await checkStep(prev, filled, this.cas, { defs: definitions(before, names), names, roles });
      if (check.status === "feil") return `med fasiten i luka holder ikke linja: ${check.detail}`;
    }
    // Each gap made is its own instance: an answer names it, so it can never fill a later gap with the same id.
    const key = randomUUID();
    field.lines.push({ source: a.uttrykk, role: field.kind === "elevarbeid" ? "elev" : "steg", check: null, gap: a.id, gapKey: key, dels: [] });
    this.secrets.gaps[a.id] = { fasit, line: id, field: field.id, key, ...(a.svar ? { final: true } : {}) };
    if (a.tekst) this.texts.push(a.tekst);
    this.enter(id, a.inn ?? "avdekk");
    this.effects.push({ op: "fokus", gap: a.id });
    return null;
  }

  /**
   * A limit gap belongs to the substitution made last, while its field holds it (activeSubstitution): the same point and
   * side, and an expression the CAS shows is the same, the one substituted into or what it was simplified to. Null when
   * it does (or there is none).
   */
  private async offSubstitution(limit: CasNode): Promise<string | null> {
    if (limit.t !== "call") return null;
    const subst = activeSubstitution(this.state);
    if (!subst) return null;
    const [expr, , point, side] = limit.args;
    const direction = side === undefined ? 0 : side.t === "num" ? Math.sign(Number(side.text)) : side.t === "neg" ? -1 : null;
    if (direction !== subst.direction) {
      return `luka spør etter en ensidig grenseverdi, men innsettingen på tavla gjelder begge sider: skriv limit(${subst.expr},x,${subst.at})=□`;
    }
    const at = parseExpr(subst.at);
    const was = parseExpr(subst.expr);
    if (!at.ok || !was.ok) return null;
    const infinite = (n: CasNode) => toGiac(n).replace(/infinity/g, "inf");
    const samePoint = /inf/.test(subst.at) || /inf/.test(toGiac(point)) ? infinite(point) === infinite(at.node) : await simplifiesEqual(point, at.node, this.cas);
    const sameExpr = samePoint && (await simplifiesEqual(expr, was.node, this.cas));
    if (sameExpr) return null;
    return `luka spør etter en annen grenseverdi enn innsettingen på tavla (${subst.expr} når x går mot ${subst.at}): skriv limit(${subst.expr},x,${subst.at})=□`;
  }

  // --- substitution and «mangler» ---------------------------------------------------------------------------------

  /**
   * `innsetting`: x goes into the numerator and the denominator apart (each simplified by the CAS, never the whole
   * expression first, which would hide 0/0), and code writes the line and the case. At infinity, each part's limit.
   */
  private async substitute(a: Extract<Action, { type: "innsetting" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && existing.kind !== "utregning") return `id-en ${a.id} er alt brukt av et felt av en annen type (bruk en ny id)`;
    const parsed = parseExpr(a.uttrykk);
    if (!parsed.ok) return `uttrykk: ${parsed.message}`;
    const node = parsed.node;
    if (node.t === "rel" || node.t === "logic" || node.t === "list") return "uttrykk er et uttrykk i x, ikke en likning eller en liste";
    const free = freeNames(node);
    if (!free.has(VARIABLE) || free.size > 1) return "uttrykket må ha x i seg, og ingen andre ukjente";
    const infinite = typeof a.mot === "string" ? /^\s*([+-]?)\s*(inf|infinity)\s*$/.exec(a.mot) : null;
    const m = typeof a.mot === "number" ? { ok: true as const, node: numberNode(a.mot) } : parseExpr(infinite ? `${infinite[1] === "-" ? "-" : ""}inf` : a.mot);
    if (!m.ok) return `mot: ${m.message}`;
    if (freeNames(m.node).size) return "mot er et tall (det oppgaven sier x går mot), eller inf";
    const at = m.node;
    const atText = toGiac(at);
    const parts = node.t === "div" ? [node.n, node.d] : [node];
    const texts = parts.map((p) => casOf(toGiac(p)));
    const atCas = casOf(atText);
    if (texts.some((t) => t === null) || atCas === null) return "koden kan ikke sette inn i dette uttrykket";
    if (!infinite) {
      // Each part must be defined at the point as written: Giac would cancel (x − 2)/(x − 2) to 1 before substituting.
      for (const p of parts) {
        const defined = await definedAtPoint(p, at, this.cas);
        if (defined === false) return `${toGiac(p)} er ikke definert i x = ${atText} (en nevner blir 0, eller et uttrykk under en rot eller i ln er utenfor); forkort først, eller vis grenseverdien med graf eller tabell`;
        if (defined === null) return `koden vet ikke om ${toGiac(p)} er definert i x = ${atText}; vis grenseverdien med graf eller tabell`;
      }
    }
    const items = texts.map((t) => (infinite ? giac`limit(${t!},x,${atCas})` : giac`simplify(subst(${t!},x=${atCas}))`));
    const out = await this.cas(casList(items));
    const values = out.ok ? parseList(out.output.trim()) : null;
    if (!values || values.length !== parts.length) return "Giac kunne ikke sette inn";
    /** A value as Giac text: an exact number, ±inf, or null (undefined, complex, or not a number). */
    const read = (v: string): string | null => {
      const t = v.trim();
      if (/^\+?infinity$/.test(t)) return "inf";
      if (t === "-infinity") return "-inf";
      if (/undef|infinity|i\b|\.|=/.test(t)) return null;
      const n = parseExpr(t);
      return n.ok && !freeNames(n.node).size ? toGiac(n.node) : null;
    };
    const [num, den] = values.map(read);
    if (num === null || (parts.length === 2 && den === null)) {
      return `x = ${atText} gir ingen verdi koden kan sette inn (${values.join(", ")}); vis grenseverdien med graf eller tabell`;
    }
    const isInf = (v: string | null | undefined) => v === "inf" || v === "-inf";
    let sub: Substitution["case"];
    let value: string | undefined;
    let rhs: string;
    if (parts.length === 1) {
      sub = isInf(num) ? "uendelig" : "tall";
      value = isInf(num) ? undefined : num;
      rhs = num;
    } else if (isInf(num) && isInf(den)) {
      sub = "∞/∞";
      rhs = `${num}/${den}`;
    } else if (den === "0") {
      sub = num === "0" ? "0/0" : "a/0";
      rhs = `${num}/0`;
    } else if (isInf(num)) {
      sub = "uendelig";
      rhs = `${num}/${den}`;
    } else {
      sub = "tall";
      if (isInf(den)) value = "0";
      else {
        const [n, d] = [casOf(num), casOf(den!)];
        // Through a list: a lone fraction comes back as «1/2=0.5».
        const q = n && d ? await this.cas(casList([giac`simplify((${n})/(${d}))`])) : null;
        const [v] = (q?.ok ? parseList(q.output.trim()) : null) ?? [];
        value = v === undefined ? undefined : (read(v) ?? undefined);
      }
      if (value === undefined) return "Giac kunne ikke regne ut verdien";
      rhs = isInf(den) ? `${num}/${den}` : value;
    }
    if (!infinite && (sub === "tall" || sub === "a/0")) {
      // A value is the limit only where both one-sided limits agree with it (floor(x) at 0 gives 0, but its limits from
      // each side are 0 and −1), and a/0 is a pole only where both are infinite. Otherwise code says it isn't decided.
      const sides = await oneSidedLimits(node, at, this.cas);
      const target = value === undefined ? null : parseExpr(value);
      const equalsValue = async (side: string) => {
        const r = read(side);
        const n = r === null ? null : parseExpr(r);
        return Boolean(n?.ok && target?.ok && (await simplifiesEqual(n.node, target.node, this.cas)));
      };
      // Giac's limits alone aren't enough: the expression must be real near the point on both sides (sqrt(−x²) at 0).
      const real = (await realAround(node, at, this.cas)) === true;
      let decided = false;
      if (real && sides && sub === "a/0") decided = sides.every((v) => /^[+-]?infinity$/.test(v.trim()));
      else if (real && sides) decided = (await equalsValue(sides[0])) && (await equalsValue(sides[1]));
      if (!decided) sub = "uavgjort";
    }
    const left = infinite
      ? parts.map((p) => `limit(${toGiac(p)},x,${atText})`).join("/")
      : toGiac(replaceVariable(node, at));
    const source = `${left}=${rhs}`;
    const id = lineId(a.id, 1);
    const addressed = addressLine(id, source, { roles: this.roles });
    if (!addressed.ok) return `koden kan ikke sette linja (${addressed.message})`;
    const NOTE: Record<Substitution["case"], string> = {
      "0/0": "ubestemt: forkort først",
      "∞/∞": "ubestemt: forenkle først",
      "a/0": "ingen endelig grenseverdi",
      uendelig: "ingen endelig grenseverdi",
      tall: "kan settes rett inn",
      uavgjort: "ikke avgjort",
    };
    const line: LineState = {
      source,
      role: "steg",
      check: null,
      dels: [],
      fordi: NOTE[sub],
      subst: { expr: toGiac(node), at: atText, case: sub, ...(value !== undefined ? { value } : {}) },
    };
    this.dropOn(a.id);
    this.place({ kind: "utregning", id: a.id, column: COLUMN[a.plass ?? ""] ?? "venstre", lines: [line] });
    this.state.substitution = { field: a.id, expr: toGiac(node), at: atText, direction: 0 };
    this.enter(a.id, a.inn);
    if (sub === "0/0") this.stop = "Forkort først";
    if (sub === "∞/∞") this.stop = "Forenkle først";
    return null;
  }

  /**
   * `mangler`: code finds with the CAS what the line is missing against what it should be (missingPart), and draws an
   * empty box where it goes: after the product for a factor, «+ box» for a term. The line as written is kept for the
   * checks; the box is a term of the line as drawn, with a path of its own. Marks deeper in the side it wraps follow it.
   */
  private async missing(a: Extract<Action, { type: "mangler" }>): Promise<string | null> {
    const target = this.resolve(a.mål, true);
    if (typeof target !== "string") return target.error;
    const [fieldId, number, ...rest] = target.split(".");
    const field = this.field(fieldId);
    if (!field || !isLineField(field) || !number || rest.length) return "mangler peker på en hel linje i en utregning eller i elevarbeidet, f.eks. e.2";
    const index = Number(number) - 1;
    const line = field.lines[index];
    if (!line || line.source === null || line.gap || line.subst || line.role === "regel") return `${target} er ikke en linje koden kan sammenligne med linja før`;
    // The box is drawn already: applying it again changes nothing (marks stay where they are).
    if (line.missing) return (this.enter(target, a.inn), null);
    const before = field.lines.slice(0, index).filter(isStepSource).map((l) => l.source);
    const names = this.names;
    const found = await missingPart(before.at(-1) ?? null, line.source, this.cas, { defs: definitions(before, names), names, roles: this.roles });
    if (!found.ok) return `${target}: ${found.message}`;
    const parsed = parseLine(line.source, { names });
    if (!parsed.ok) return parsed.message;
    const node = parsed.line.node;
    const box: CasNode = { t: "sym", name: GAP_NAME, primes: 0 };
    const side = node.t === "rel" ? node.xs[node.xs.length - 1] : node;
    const sidePath = node.t !== "rel" ? target : node.xs.length === 2 ? `${target}.h` : `${target}.s${node.xs.length}`;
    let boxed: CasNode;
    let wrapped: string | null = null;
    if (found.kind === "faktor") {
      if (side.t === "mul" && !side.run) boxed = { ...side, factors: [...side.factors, box] };
      else {
        boxed = { t: "mul", factors: [side, box] };
        wrapped = `${sidePath}.f1`;
      }
    } else if (side.t === "add" && !side.run) boxed = { ...side, terms: [...side.terms, { minus: false, x: box }] };
    else {
      boxed = { t: "add", terms: [{ minus: false, x: side }, { minus: false, x: box }] };
      wrapped = `${sidePath}.t1`;
    }
    const whole: CasNode = node.t === "rel" ? { ...node, xs: [...node.xs.slice(0, -1), boxed] } : boxed;
    const shown = `${parsed.line.lead ?? ""}${toGiac(whole)}`;
    const addressed = addressLine(target, shown, { roles: this.roles, dels: line.dels, gap: true });
    if (!addressed.ok) return `koden kan ikke tegne boksen (${addressed.message})`;
    const path = addressed.line.terms.find((t) => t.gap)?.path;
    if (!path) return "koden kan ikke tegne boksen";
    if (wrapped) {
      // The side became a product or a sum with the old side as its first part: marks on it move with it.
      const move = (p: string) => (p !== target && (p === sidePath || p.startsWith(`${sidePath}.`)) ? `${wrapped}${p.slice(sidePath.length)}` : p);
      this.state.marks = this.state.marks.map((m) => (m.kind === "pil" ? { ...m, from: move(m.from), to: move(m.to) } : { ...m, target: move(m.target) }));
    }
    line.missing = { kind: found.kind, shown, path };
    // What is missing stays code's until the work is solved: then the box shows it.
    this.secrets.missing = { ...this.secrets.missing, [target]: found.value };
    this.enter(target, a.inn);
    return null;
  }

  // --- addresses and marks ----------------------------------------------------------------------------------------

  /** An address as a path on the board; quoting a term in a line makes it a term if needed (and keeps it so). */
  resolve(address: string, forMark: boolean): string | { error: string } {
    const a = parseAddress(address);
    if (!a) return { error: `«${address}» er ikke en adresse (objekt.linje[del], f.eks. e.2[2*x])` };
    const gapLine = this.secrets.gaps[a.object]?.line;
    const field = this.field(a.object) ?? (gapLine ? this.field(gapLine.split(".")[0]) : undefined);
    if (field && isLineField(field)) {
      let n: number;
      if (gapLine && !this.field(a.object)) {
        if (a.part) return { error: `skriv luka som «${a.object}» eller linja som «${gapLine}»` };
        n = Number(gapLine.split(".")[1]);
      } else if (!a.part) {
        if (a.del) return { error: `skriv linja: ${a.object}.1[${a.del}]` };
        return field.id;
      } else if (/^\d+$/.test(a.part)) n = Number(a.part);
      else return { error: `linjene i ${field.id} telles fra 1 (${field.id}.1 til ${field.id}.${field.lines.length})` };
      const line = field.lines[n - 1];
      if (!line) return { error: `${field.id} har ${field.lines.length} linje${field.lines.length === 1 ? "" : "r"}` };
      const id = lineId(field.id, n);
      if (!a.del) return id;
      if (line.source === null) return { error: `${id} er skrevet med tex, så den kan ikke deles opp` };
      const addressed = addressLine(id, drawnSource(line)!, { roles: this.roles, dels: line.dels, gap: Boolean(line.gap || line.missing) });
      if (!addressed.ok) return { error: addressed.message };
      const found = findDel(addressed.line, a.del);
      if (!found.ok) return { error: found.message };
      line.dels = [...(found.line.options.dels ?? [])];
      return found.path;
    }
    if (field) {
      if (a.del) return { error: `del ([…]) virker bare i linjer i en utregning eller i elevarbeidet` };
      if (field.kind === "graf" && a.part && !field.objects.some((o) => o.view.id === a.part)) {
        return { error: `${a.part} er ikke i grafen ${field.id} (der er: ${field.objects.map((o) => o.view.id).join(", ") || "ingenting"})` };
      }
      return this.markable(a.part ? `${field.id}.${a.part}` : field.id, address, forMark);
    }
    // A glow can light up a mark the tutor made.
    if (!forMark && !a.part && !a.del && this.state.marks.some((m) => m.id === a.object)) return a.object;
    for (const g of this.graphs()) {
      if (g.objects.some((o) => o.view.id === a.object)) {
        if (a.part || a.del) return { error: `et objekt i grafen adresseres som ${g.id}.${a.object}` };
        return this.markable(objectPath(g.id, a.object), address, forMark);
      }
    }
    const there = [
      ...this.state.fields.map((f) => f.id),
      ...this.graphs().flatMap((g) => g.objects.map((o) => `${g.id}.${o.view.id}`)),
      ...Object.keys(this.secrets.gaps),
    ];
    return { error: `«${a.object}» finnes ikke på tavla (der er: ${there.join(", ") || "ingenting"})` };
  }

  private markable(path: string, address: string, forMark: boolean): string | { error: string } {
    if (forMark && !TARGET_PATH.test(path)) return { error: `et merke kan ikke festes til «${address}»` };
    return path;
  }

  private nextMarkId(): string {
    let id: string;
    do id = `m${++this.state.counter}`;
    while (this.takenBy(id));
    return id;
  }

  private mark(a: Extract<Action, { type: "tusj" | "ring" | "stryk" | "understrek" | "lapp" | "pil" }>): string | null {
    if (a.id) {
      const taken = this.takenBy(a.id);
      if (taken && taken !== "et merke") return `id-en ${a.id} er alt brukt av ${taken}`;
    }
    const id = a.id ?? this.nextMarkId();
    let mark: MarkView;
    if (a.type === "pil") {
      const from = this.resolve(a.fra, true);
      if (typeof from !== "string") return `fra: ${from.error}`;
      const to = this.resolve(a.til, true);
      if (typeof to !== "string") return `til: ${to.error}`;
      if (from === to) return "pila går fra og til det samme";
      mark = { kind: "pil", id, from, to, ...(a.tekst ? { text: a.tekst } : {}) };
    } else {
      const target = this.resolve(a.mål, true);
      if (typeof target !== "string") return target.error;
      if (a.type === "lapp") mark = { kind: "lapp", id, target, text: a.tekst };
      else mark = { kind: a.type, id, target, ...("tekst" in a && a.tekst ? { text: a.tekst } : {}), byCode: false };
    }
    if ("tekst" in a && a.tekst) this.texts.push(a.tekst);
    const i = this.state.marks.findIndex((m) => m.id === id);
    if (i >= 0) {
      if (this.state.marks[i].kind === "ring" && (this.state.marks[i] as { byCode?: boolean }).byCode) return `${id} er satt av koden`;
      this.state.marks[i] = mark;
    } else this.state.marks.push(mark);
    this.enter(id, a.inn);
    return null;
  }

  private async note(a: Extract<Action, { type: "notat" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && (existing.kind !== "ferdig" || existing.view.kind !== "notat")) return `id-en ${a.id} er alt brukt av et annet felt`;
    let at: string | undefined;
    let column: Column = "venstre";
    if (a.ved) {
      const target = this.resolve(a.ved, true);
      if (typeof target !== "string") return `ved: ${target.error}`;
      at = target;
      const owner = this.field(target.split(".")[0]);
      if (owner && "column" in owner) column = owner.column;
      else if (owner?.kind === "ferdig") column = owner.view.column;
    }
    this.texts.push(a.tekst);
    this.place({ kind: "ferdig", id: a.id, view: { kind: "notat", id: a.id, column, text: a.tekst, ...(at ? { at } : {}) } });
    this.enter(a.id, a.inn);
    return null;
  }

  private remove(id: string): string | null {
    const field = this.field(id);
    if (field) {
      this.state.fields = this.state.fields.filter((f) => f.id !== id);
      this.dropOn(id);
      return null;
    }
    const mark = this.state.marks.find((m) => m.id === id);
    if (mark) {
      if (mark.kind === "ring" && mark.byCode) return `${id} er satt av koden og kan ikke fjernes`;
      this.state.marks = this.state.marks.filter((m) => m.id !== id);
      return null;
    }
    const gap = this.secrets.gaps[id];
    if (gap) {
      const f = this.field(gap.field);
      if (!f || !isLineField(f) || lineId(f.id, f.lines.length) !== gap.line) return `luka ${id} er ikke siste linje i ${gap.field}; erstatt feltet i stedet`;
      f.lines.pop();
      delete this.secrets.gaps[id];
      this.dropOnPath(gap.line);
      return null;
    }
    for (const g of this.graphs()) {
      const i = g.objects.findIndex((o) => o.view.id === id);
      if (i >= 0) {
        g.objects.splice(i, 1);
        this.dropOnPath(`${g.id}.${id}`);
        return null;
      }
      const p = g.parameters.findIndex((q) => q.id === id);
      if (p >= 0) return `parameteren ${id} brukes av grafen; fjern grafen ${g.id} i stedet`;
    }
    return `«${id}» finnes ikke på tavla`;
  }

  private dropOnPath(path: string) {
    const on = (p: string) => p === path || p.startsWith(`${path}.`);
    this.state.marks = this.state.marks.filter((m) => !(m.kind === "pil" ? [m.from, m.to] : [m.target]).some(on));
  }

  // --- the graph --------------------------------------------------------------------------------------------------

  private graph(a: Extract<Action, { type: "graf" }>, existing: FieldState | undefined): string | null {
    if (existing && existing.kind !== "graf") return `id-en ${a.id} er alt brukt av et felt av en annen type`;
    const column = COLUMN[a.plass ?? ""] ?? "høyre";
    // A graph given again keeps what is drawn in it: the tutor changes the window.
    this.place({
      kind: "graf",
      id: a.id,
      column,
      x: a.x,
      y: a.y ?? null,
      parameters: existing?.kind === "graf" ? existing.parameters : [],
      objects: existing?.kind === "graf" ? existing.objects : [],
    });
    this.enter(a.id, a.inn);
    return null;
  }

  /** The newest graph, or a new one (x from −5 to 5) when the board has none. */
  private ensureGraph(): GraphField | string {
    const graphs = this.graphs();
    if (graphs.length) return graphs[graphs.length - 1];
    if (this.field("g")) return "lag en graf først: {\"type\":\"graf\",\"x\":[-5,5]}";
    const g: GraphField = { kind: "graf", id: "g", column: "høyre", x: [-5, 5], y: null, parameters: [], objects: [] };
    this.state.fields.push(g);
    return g;
  }

  private scope(g: GraphField, upTo?: number): Scope {
    const params = new Map(g.parameters.map((p) => [p.id, p.value]));
    const defs = new Map<string, CasNode>();
    // Each curve in the scope it was written in: the parameters and the curves before it (gg(x) = ff(x) + 1).
    for (const o of g.objects.slice(0, upTo)) {
      if (o.view.kind !== "kurve") continue;
      const parsed = parseExpr(o.view.giac, { names: new Set([...params.keys(), ...defs.keys()]) });
      if (parsed.ok) defs.set(o.view.id, parsed.node);
    }
    return { params, defs };
  }

  private async graphObject(a: GraphObjectState["def"]): Promise<string | null> {
    const g = this.ensureGraph();
    if (typeof g === "string") return g;
    if (this.field(a.id)) return `id-en ${a.id} er alt brukt av et felt`;
    if (RESERVED.has(a.id)) return `«${a.id}» kan ikke være en id i grafen`;
    const i = g.objects.findIndex((o) => o.view.id === a.id);
    const view = await this.objectView(a, g, i >= 0 ? i : g.objects.length);
    if (typeof view === "string") return view;
    if (i >= 0) g.objects[i] = { def: a, view };
    else g.objects.push({ def: a, view });
    this.enter(`${g.id}.${a.id}`, "inn" in a ? a.inn : undefined);
    if ("tekst" in a && a.tekst) this.texts.push(a.tekst);
    // Objects after it may depend on it (a point on a curve that was replaced).
    return i >= 0 ? this.recompute(g) : null;
  }

  /** Computes every object of a graph again, in order (after a parameter or a point changed). */
  private async recompute(g: GraphField): Promise<string | null> {
    for (let i = 0; i < g.objects.length; i++) {
      const view = await this.objectView(g.objects[i].def, g, i);
      if (typeof view === "string") return `${g.objects[i].view.id}: ${view}`;
      g.objects[i] = { def: g.objects[i].def, view };
    }
    return null;
  }

  private slot(rolle: string | undefined): RoleSlot | undefined | string {
    if (!rolle) return undefined;
    if (rolle === "fokus" || rolle === "hjelp") return rolle;
    const role = this.roles.find((r) => r.name === rolle.replace(/[′’]/g, "'"));
    return role ? roleSlot(role) : `rollen «${rolle}» er ikke bundet (bruk roller først)`;
  }

  private curve(g: GraphField, id: string, upTo: number): CasNode | string {
    const o = g.objects.slice(0, upTo).find((x) => x.view.id === id);
    if (!o || o.view.kind !== "kurve") return `«${id}» er ikke en funksjon i grafen`;
    return this.scope(g, upTo).defs.get(id) ?? `«${id}» kan ikke regnes med`;
  }

  private async point(g: GraphField, ref: string | [number | string, number | string], upTo: number): Promise<[number, number] | string> {
    if (typeof ref === "string") {
      const o = g.objects.slice(0, upTo).find((x) => x.view.id === ref);
      if (!o || (o.view.kind !== "punkt" && o.view.kind !== "hull")) return `«${ref}» er ikke et punkt i grafen`;
      return [o.view.x, o.view.y];
    }
    const scope = this.scope(g, upTo);
    const x = await numberValue(ref[0], scope, this.cas);
    if (typeof x !== "number") return x.error;
    const y = await numberValue(ref[1], scope, this.cas);
    if (typeof y !== "number") return y.error;
    return [x, y];
  }

  private async objectView(a: GraphObjectState["def"], g: GraphField, index: number): Promise<GraphObjectView | string> {
    const scope = this.scope(g, index);
    const cas = this.cas;
    const slot = "rolle" in a ? this.slot(a.rolle) : undefined;
    if (typeof slot === "string" && !(["fokus", "hjelp"] as string[]).includes(slot) && !/^[1-4]d?$/.test(slot)) return slot;
    const slotPart = slot ? { slot: slot as RoleSlot } : {};
    const num = async (v: number | string) => {
      const r = await numberValue(v, scope, cas);
      return typeof r === "number" ? r : r.error;
    };
    switch (a.type) {
      case "funksjon": {
        const parsed = parseScoped(a.uttrykk, scope, new Set([VARIABLE]));
        if (!parsed.ok) return parsed.message;
        if (parsed.node.t === "rel") return "skriv bare uttrykket for funksjonen, uten f(x)=";
        const giac = toGiac(parsed.node);
        const label = casToLatex(`${a.id}(x)=${giac}`) ?? casToLatex(giac) ?? a.id;
        const view: GraphObjectView = { kind: "kurve", id: a.id, giac, label, ...slotPart };
        // The browser samples the curve with the board's evaluator: what it can't draw is never shown.
        const params = Object.fromEntries(g.parameters.map((p) => [p.id, p.value]));
        const fns = curveFunctions([...g.objects.slice(0, index).map((o) => o.view), view], params);
        if (!drawable(fns[a.id], g.x)) return "kurven kan ikke tegnes; skriv funksjonsuttrykket ut, uten diff, limit, int eller sum";
        return view;
      }
      case "punkt": {
        const x = await num(a.x);
        if (typeof x === "string") return x;
        if (a.på) {
          const f = this.curve(g, a.på, index);
          if (typeof f === "string") return f;
          const y = await valueAt(f, x, scope, cas);
          if (y === null) return `${a.på} er ikke definert i x = ${plain(x)} (bruk hull for et hull i kurven)`;
          return { kind: "punkt", id: a.id, x, y, on: a.på, ...slotPart };
        }
        const y = await num(a.y!);
        if (typeof y === "string") return y;
        return { kind: "punkt", id: a.id, x, y, ...slotPart };
      }
      case "hull": {
        const f = this.curve(g, a.kurve, index);
        if (typeof f === "string") return f;
        const x = await num(a.x);
        if (typeof x === "string") return x;
        const hole = await checkHole(f, x, cas, { defs: scope.defs, params: scope.params });
        if (!hole.ok) return `${a.kurve}: ${hole.message}`;
        if (hole.value === null) return `${a.kurve}: høyden til hullet er ikke et reelt tall`;
        return { kind: "hull", id: a.id, curve: a.kurve, x, y: hole.value };
      }
      case "linje": {
        const A = await this.point(g, a.gjennom[0], index);
        if (typeof A === "string") return A;
        if (a.gjennom.length === 2) {
          const B = await this.point(g, a.gjennom[1], index);
          if (typeof B === "string") return B;
          if (A[0] === B[0] && A[1] === B[1]) return "punktene er like";
          return { kind: "linje", id: a.id, through: A, slope: A[0] === B[0] ? null : (B[1] - A[1]) / (B[0] - A[0]), ...slotPart };
        }
        if (a.stigning === undefined) return "en linje gjennom ett punkt trenger stigning";
        const m = await num(a.stigning);
        if (typeof m === "string") return m;
        return { kind: "linje", id: a.id, through: A, slope: m, ...slotPart };
      }
      case "tangent": {
        const f = this.curve(g, a.kurve, index);
        if (typeof f === "string") return f;
        const x = await num(a.x);
        if (typeof x === "string") return x;
        const [y, m] = await Promise.all([valueAt(f, x, scope, cas), slopeAt(f, x, scope, cas)]);
        if (y === null || m === null) return `${a.kurve} er ikke deriverbar i x = ${plain(x)}`;
        return { kind: "tangent", id: a.id, through: [x, y], slope: m, ...slotPart };
      }
      case "segment":
      case "vektor": {
        const from = await this.point(g, a.fra, index);
        if (typeof from === "string") return `fra: ${from}`;
        const to = await this.point(g, a.til, index);
        if (typeof to === "string") return `til: ${to}`;
        return {
          kind: a.type,
          id: a.id,
          from,
          to,
          dashed: a.type === "segment" && a.stil === "stiplet",
          components: a.type === "vektor" && Boolean(a.komponenter),
          ...slotPart,
        };
      }
      case "område": {
        const f = this.curve(g, a.kurve, index);
        if (typeof f === "string") return f;
        if (a.mot) {
          const h = this.curve(g, a.mot, index);
          if (typeof h === "string") return h;
        }
        const from = await num(a.fra);
        if (typeof from === "string") return from;
        const to = await num(a.til);
        if (typeof to === "string") return to;
        if (from >= to) return "området må gå fra lavt til høyt";
        return { kind: "område", id: a.id, curve: a.kurve, from, to, ...(a.mot ? { against: a.mot } : {}), ...slotPart };
      }
      case "intervall": {
        const from = await num(a.fra);
        if (typeof from === "string") return from;
        const to = await num(a.til);
        if (typeof to === "string") return to;
        return { kind: "intervall", id: a.id, from, to, ...(a.tekst ? { text: a.tekst } : {}) };
      }
      case "asymptote": {
        const v = await num((a.x ?? a.y)!);
        if (typeof v === "string") return v;
        return a.x !== undefined ? { kind: "asymptote", id: a.id, x: v } : { kind: "asymptote", id: a.id, y: v };
      }
      case "verdi": {
        const name = parseScoped(a.navn, scope, new Set([VARIABLE]));
        if (!name.ok) return name.message;
        const value = parseScoped(a.uttrykk, scope);
        if (!value.ok) return value.message;
        if (freeNames(value.node).has(VARIABLE)) return `uttrykket til en verdi kan ikke ha x i seg (skriv f(2), ikke f(x))`;
        const latex = await valueLatex(value.node, scope, cas, a.desimaler);
        if (typeof latex !== "string") return latex.error;
        if (a.ved && !g.objects.slice(0, index).some((o) => o.view.id === a.ved)) return `«${a.ved}» er ikke i grafen`;
        return { kind: "verdi", id: a.id, name: casToLatex(a.navn) ?? toGiac(name.node), value: latex, ...(a.ved ? { at: a.ved } : {}) };
      }
    }
  }

  private async animate(a: Extract<Action, { type: "animer" }>): Promise<string | null> {
    const g = this.graphs().find((x) => x.parameters.some((p) => p.id === a.parameter));
    if (!g) return `parameteren «${a.parameter}» finnes ikke (lag den med parameter først)`;
    const p = g.parameters.find((x) => x.id === a.parameter)!;
    if (p.slider && !(p.slider[0] <= a.til && a.til <= p.slider[1])) return `${a.til} er utenfor glideren til ${p.id}`;
    const from = p.value;
    p.value = a.til;
    const problem = await this.recompute(g);
    if (problem) return `med ${p.id} = ${plain(a.til)}: ${problem}`;
    this.effects.push({
      op: "animer",
      graph: g.id,
      parameter: p.id,
      from,
      to: a.til,
      seconds: a.sekunder ?? 3,
      ...(a.stopp ? { stops: a.stopp } : {}),
      ...(a.skala === "log" ? { log: true } : {}),
      ...(a.samtidig ? { together: true } : {}),
    });
    return null;
  }

  private async move(a: Extract<Action, { type: "flytt" }>): Promise<string | null> {
    for (const g of this.graphs()) {
      const i = g.objects.findIndex((o) => o.view.id === a.punkt);
      if (i < 0) continue;
      const o = g.objects[i];
      if (o.def.type !== "punkt" || o.view.kind !== "punkt") return `bare punkter kan flyttes (${a.punkt} er ${o.def.type})`;
      const from = a.fra ?? o.view.x;
      const def = { ...o.def, x: a.til };
      const view = await this.objectView(def, g, i);
      if (typeof view === "string") return view;
      if (a.fra !== undefined) {
        const start = await this.objectView({ ...o.def, x: a.fra }, g, i);
        if (typeof start === "string") return `fra: ${start}`;
      }
      g.objects[i] = { def, view };
      const problem = await this.recompute(g);
      if (problem) return problem;
      this.effects.push({ op: "flytt", graph: g.id, point: a.punkt, from, to: a.til, seconds: a.sekunder ?? 3 });
      return null;
    }
    return `punktet «${a.punkt}» finnes ikke i grafen`;
  }

  // --- tables, sign charts, number lines --------------------------------------------------------------------------

  private async table(a: Extract<Action, { type: "tabell" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && (existing.kind !== "ferdig" || existing.view.kind !== "tabell")) return `id-en ${a.id} er alt brukt av et annet felt`;
    const g = this.graphs().at(-1);
    const scope: Scope = g ? this.scope(g) : { params: new Map(), defs: new Map() };
    const columns: CasNode[] = [];
    for (const [i, k] of a.kolonner.entries()) {
      const parsed = parseScoped(k.uttrykk, scope, new Set([a.variabel]));
      if (!parsed.ok) return `kolonner[${i}]: ${parsed.message}`;
      columns.push(parsed.node);
    }
    const xs: { value: number; latex: string }[] = [];
    for (const v of a.verdier) {
      const value = await numberValue(v, scope, this.cas);
      if (typeof value !== "number") return value.error;
      xs.push({ value, latex: typeof v === "number" ? decimalLatex(v) : (casToLatex(v) ?? decimalLatex(value)) });
    }
    // The table's calculations are reserved before any is scheduled.
    if (this.budget && this.budget.remaining() < xs.length * columns.length) {
      return `tabellen trenger ${xs.length * columns.length} CAS-kall, men svaret har ${this.budget.remaining()} igjen`;
    }
    const cells = await Promise.all(
      xs.map((x) =>
        Promise.all(
          columns.map(async (c) => {
            const v = await cellValue(c, a.variabel, x.value, scope, this.cas);
            return v === null ? "\\text{udefinert}" : decimalLatex(v);
          })
        )
      )
    );
    this.place({
      kind: "ferdig",
      id: a.id,
      view: {
        kind: "tabell",
        id: a.id,
        column: COLUMN[a.plass ?? ""] ?? "høyre",
        header: [a.variabel, ...a.kolonner.map((k) => casToLatex(k.navn) ?? k.navn)],
        rows: xs.map((x, i) => ({ x: x.latex, cells: cells[i] })),
      },
    });
    this.dropOn(a.id);
    this.enter(a.id, a.inn);
    return null;
  }

  private async signChart(a: Extract<Action, { type: "fortegnslinje" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && (existing.kind !== "ferdig" || existing.view.kind !== "fortegnslinje")) return `id-en ${a.id} er alt brukt av et annet felt`;
    const g = this.graphs().at(-1);
    const scope: Scope = g ? this.scope(g) : { params: new Map(), defs: this.lineDefinitions() };
    const parsed = parseScoped(a.uttrykk, scope, new Set([VARIABLE]));
    if (!parsed.ok) return parsed.message;
    const s = await analyseSigns(parsed.node, scope, this.cas);
    if ("error" in s) return s.error;
    const atFor = (f: { zeros: number[]; denominator: boolean }) =>
      s.points.map((p) => (f.zeros.some((z) => Math.abs(z - p.x) < 1e-9) ? (f.denominator ? "×" : "0") : "") as "0" | "×" | "");
    type Row = { label: string; signs: ("+" | "-")[]; at: ("0" | "×" | "")[] };
    const rows: (Omit<Row, "signs"> & { signs: ("+" | "-" | "0")[] })[] = [];
    const nonConstant = s.factors.length;
    if (nonConstant > 1 || s.constant < 0) {
      if (s.constant < 0) rows.push({ label: decimalLatex(s.constant), signs: s.tests.map(() => "-"), at: s.points.map(() => "") });
      for (const f of s.factors) rows.push({ label: casToLatex(toGiac(f.node)) ?? toGiac(f.node), signs: s.tests.map((t) => signAt(f.node, t)), at: atFor(f) });
    }
    const productAt = s.points.map((p) => {
      const hit = s.factors.filter((f) => f.zeros.some((z) => Math.abs(z - p.x) < 1e-9));
      return (p.excluded || hit.some((f) => f.denominator) ? "×" : hit.length ? "0" : "") as "0" | "×" | "";
    });
    const label = a.navn ? (casToLatex(a.navn) ?? a.navn) : (casToLatex(a.uttrykk) ?? toGiac(parsed.node));
    rows.push({ label, signs: s.tests.map((t) => signAt(s.factored, t)), at: productAt });
    // A sign chart shows + or − between the points; an expression that is 0 on a whole interval has no chart.
    if (rows.some((r) => r.signs.includes("0"))) return "uttrykket er null på et helt intervall, så det har ingen fortegnslinje";
    this.place({
      kind: "ferdig",
      id: a.id,
      view: { kind: "fortegnslinje", id: a.id, column: COLUMN[a.plass ?? ""] ?? "høyre", points: s.points.map((p) => p.latex), rows: rows as Row[] },
    });
    this.dropOn(a.id);
    this.enter(a.id, a.inn);
    return null;
  }

  /** Functions defined in the board's worked lines (f(x) = …), for expressions outside a graph. */
  private lineDefinitions() {
    const sources = this.state.fields.filter(isLineField).flatMap((f) => f.lines.filter((l) => l.source && !l.gap && !l.subst).map((l) => l.source!));
    return definitions(sources, this.names);
  }

  private async numberLine(a: Extract<Action, { type: "tallinje" }>, existing: FieldState | undefined): Promise<string | null> {
    if (existing && (existing.kind !== "ferdig" || existing.view.kind !== "tallinje")) return `id-en ${a.id} er alt brukt av et annet felt`;
    const scope: Scope = { params: new Map(), defs: this.lineDefinitions() };
    const points: { x: number; label: string; open: boolean }[] = [];
    const intervals: { from: number | null; to: number | null; openFrom: boolean; openTo: boolean }[] = [];
    const bound = async (v: string): Promise<number | null | string> => {
      if (/^[+-]?(inf|infinity)$/.test(v.trim())) return null;
      const r = await numberValue(v, scope, this.cas);
      return typeof r === "number" ? r : r.error;
    };
    if (a.ulikhet) {
      const parsed = parseScoped(a.ulikhet, scope, new Set([VARIABLE]));
      if (!parsed.ok) return parsed.message;
      const n = parsed.node;
      if (n.t !== "rel" || n.xs.length !== 2) return "ulikhet må være én ulikhet eller likning, f.eks. x^2-4<0";
      const op = n.ops[0];
      const diff: CasNode = { t: "add", terms: [{ minus: false, x: n.xs[0] }, { minus: true, x: n.xs[1] }] } as CasNode;
      const s = await analyseSigns(diff, scope, this.cas);
      if ("error" in s) return s.error;
      const zero = (x: number) => s.factors.some((f) => !f.denominator && f.zeros.some((z) => Math.abs(z - x) < 1e-9));
      const pole = (x: number) =>
        s.points.some((p) => p.excluded && Math.abs(p.x - x) < 1e-9) || s.factors.some((f) => f.denominator && f.zeros.some((z) => Math.abs(z - x) < 1e-9));
      // Each relation explicitly: which signs are in the set between the points, and whether a zero is.
      const RELATIONS: Record<string, { signs: ("+" | "-")[]; zero: boolean }> = {
        "<": { signs: ["-"], zero: false },
        "<=": { signs: ["-"], zero: true },
        ">": { signs: ["+"], zero: false },
        ">=": { signs: ["+"], zero: true },
        "=": { signs: [], zero: true },
        "==": { signs: [], zero: true },
        "!=": { signs: ["+", "-"], zero: false },
      };
      const relation = RELATIONS[op];
      if (!relation) return `relasjonen ${op} kan ikke vises på en tallinje`;
      const want = (sign: "+" | "-" | "0") => (sign === "0" ? relation.zero : relation.signs.includes(sign));
      const closed = relation.zero;
      const inSet = s.tests.map((t) => want(signAt(s.factored, t)));
      const pointIn = s.points.map((p) => closed && zero(p.x) && !pole(p.x));
      // Walk the line left to right and collect the intervals (and points) in the set.
      let start: { from: number | null; open: boolean } | null = inSet[0] ? { from: null, open: true } : null;
      for (const [i, p] of s.points.entries()) {
        const left = inSet[i];
        const right = inSet[i + 1];
        if (start && left && right && pointIn[i]) continue;
        if (start && left) {
          intervals.push({ from: start.from, to: p.x, openFrom: start.open, openTo: !pointIn[i] });
          start = null;
        }
        if (right) start = { from: p.x, open: !pointIn[i] };
        else if (pointIn[i] && !left) points.push({ x: p.x, label: p.latex, open: false });
      }
      if (start) intervals.push({ from: start.from, to: null, openFrom: start.open, openTo: true });
      for (const iv of intervals) {
        for (const [end, open] of [[iv.from, iv.openFrom], [iv.to, iv.openTo]] as const) {
          const p = end === null ? undefined : s.points.find((q) => Math.abs(q.x - end) < 1e-9);
          if (p && !points.some((q) => q.x === p.x)) points.push({ x: p.x, label: p.latex, open });
        }
      }
    }
    for (const p of a.punkter ?? []) {
      const x = await numberValue(p.x, scope, this.cas);
      if (typeof x !== "number") return x.error;
      points.push({ x, label: casToLatex(p.x) ?? decimalLatex(x), open: Boolean(p.åpen) });
    }
    for (const iv of a.intervaller ?? []) {
      const from = await bound(iv.fra);
      if (typeof from === "string") return from;
      const to = await bound(iv.til);
      if (typeof to === "string") return to;
      intervals.push({ from, to, openFrom: from === null || Boolean(iv.åpenFra), openTo: to === null || Boolean(iv.åpenTil) });
      for (const [v, src, open] of [[from, iv.fra, Boolean(iv.åpenFra)], [to, iv.til, Boolean(iv.åpenTil)]] as const) {
        if (v !== null && !points.some((q) => q.x === v)) points.push({ x: v, label: casToLatex(src) ?? decimalLatex(v), open });
      }
    }
    points.sort((p, q) => p.x - q.x);
    this.place({ kind: "ferdig", id: a.id, view: { kind: "tallinje", id: a.id, column: COLUMN[a.plass ?? ""] ?? "høyre", points, intervals } });
    this.dropOn(a.id);
    this.enter(a.id, a.inn);
    return null;
  }

  // --- the guard over the step's text -----------------------------------------------------------------------------

  /**
   * The sentence, the heading, the buttons and every text the step put on the board: no CAS syntax in buttons or
   * notes, no open gap's answer, and no claim that the student's work is right where code found a line that doesn't
   * hold.
   */
  async guardTexts(step: Step, shown: readonly string[], rightGap = false): Promise<{ code: RefusalCode; message: string } | null> {
    for (const t of [...(step.valg ?? []), ...this.texts]) {
      const problem = casSyntaxProblem(t);
      if (problem) return { code: "tekst", message: problem };
    }
    const all = [step.si, step.overskrift ?? "", ...(step.valg ?? []), ...this.texts, ...shown].filter(Boolean);
    const leak = await this.leak(all);
    if (leak) return leak;
    const said = [step.si, step.overskrift ?? ""];
    // After a gap code graded right, claims are backed by that check, not held against older ringed lines.
    if (rightGap) return null;
    const claim = claimProblem(said, this.state) ?? unsupportedClaim(said, this.state);
    return claim ? { code: "påstand", message: claim } : null;
  }

  /**
   * Whether the texts give away an open gap's answer. Fails closed: when a check can't run (the CAS budget is used up,
   * or Giac fails), the texts are not shown.
   */
  async leak(texts: readonly string[]): Promise<{ code: RefusalCode; message: string } | null> {
    const open = Object.entries(this.secrets.gaps).filter(([, gap]) => gap.fasit && !gap.answered);
    if (!open.length || !texts.length) return null;
    const failures: string[] = [];
    const cas: Cas = async (expr) => {
      const res = await this.cas(expr);
      if (!res.ok) failures.push(res.message);
      return res;
    };
    for (const [id, gap] of open) {
      const reason = await revealsAnswer(texts, gap.fasit!, cas);
      if (reason) return { code: "lekk", message: `teksten røper svaret i luka ${id}: ${reason}` };
    }
    if (failures.length) {
      return failures.includes(OVER_BUDGET)
        ? { code: "budsjett", message: OVER_BUDGET }
        : { code: "lekk", message: "koden kunne ikke sjekke at teksten ikke røper svaret i en luke" };
    }
    return null;
  }
}

/** Whether any text gives away the answer of a gap that is open on the board (for text outside a step). */
export async function leakProblem(
  texts: readonly string[],
  state: BoardState,
  secrets: BoardSecrets,
  cas: Cas
): Promise<{ code: RefusalCode; message: string } | null> {
  return new StepRun(state, secrets, cas).leak(texts);
}

// Re-exported for the description of the board («[Tavla nå]»).
export { nodeAt };
