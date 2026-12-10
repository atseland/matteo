/**
 * Which practice template a finished task on the board is, read from the board itself: the rule line (role `regel`),
 * the roles, the kinds of fields (a sign chart, a graph with a hole or a tangent), and the function or equation the
 * task is about. Null when nothing fits: then no «Prøv en lignende» is offered. Only a limit task asks the CAS (is it a
 * hole?); every other template is read from the board alone.
 */
import type { Cas } from "../../cas";
import { definitions, isLimit } from "../../check";
import { expandNames, parseExpr, parseLine, toGiac, VARIABLE, walk, type CasNode } from "../../expr";
import { activeSubstitution, isLineField, type BoardSecrets, type BoardState } from "../state";
import { holeLimit, type TemplateId } from "./templates";

export type Detected = { template: TemplateId; /** The task's own expression (Giac), so it isn't given again. */ key: string | null };

const compact = (s: string) => s.replace(/\s+/g, "");

const has = (n: CasNode, test: (m: CasNode) => boolean) => [...walk(n)].some(test);
const isE = (n: CasNode) => n.t === "sym" && n.name === "e";
const isExp = (n: CasNode) => (n.t === "pow" && isE(n.b)) || (n.t === "call" && n.name === "exp");
const isCall = (n: CasNode, names: readonly string[]) => n.t === "call" && names.includes(n.name);
const isX = (n: CasNode) => n.t === "sym" && n.name === VARIABLE;
/** The argument of e^(…), exp(…) or ln(…). */
const inner = (n: CasNode): CasNode | null => (n.t === "pow" && isE(n.b) ? n.e : n.t === "call" && n.args.length === 1 ? n.args[0] : null);
const transcendental = (n: CasNode) => has(n, (m) => isExp(m) || isCall(m, ["ln", "log", "sin", "cos"]));

/** The kind of product rule task by its non-polynomial factor. */
function productKind(n: CasNode | null, text = ""): TemplateId | null {
  const t = n ? toGiac(n) : text;
  if (/\bln\(|\blog\(/.test(t)) return "produkt-ln";
  if (/\b(sin|cos)\(/.test(t)) return "produkt-trig";
  if (/\be\^|\bexp\(/.test(t)) return "produkt-exp";
  return null;
}

/** The kind of chain rule task by its outer function. */
function chainKind(n: CasNode | null, text = ""): TemplateId | null {
  if (n) {
    if (isCall(n, ["ln", "log"])) return "kjerne-ln";
    if (isExp(n)) return "kjerne-exp";
    if (n.t === "pow" && n.e.t === "num" && !isX(n.b)) return "kjerne-potens";
    if (n.t === "mul" && n.factors.length === 2 && n.factors[0].t === "num") return chainKind(n.factors[1]);
    return null;
  }
  if (/\bln\(/.test(text)) return "kjerne-ln";
  if (/\be\^|\bexp\(/.test(text)) return "kjerne-exp";
  if (/\^/.test(text)) return "kjerne-potens";
  return null;
}

/** A function's own shape, without a rule on the board: f(x) = x²·eˣ is the product rule, e^(3x²) the chain rule. */
function shapeKind(n: CasNode): TemplateId | null {
  if (n.t === "div" && (has(n.n, isX) || has(n.d, isX)) && has(n.d, isX)) return "kvotient";
  if (n.t === "mul") {
    const factors = n.factors.filter((f) => f.t !== "num");
    const withX = factors.filter((f) => has(f, isX));
    if (withX.length >= 2 && withX.some(transcendental) && withX.some((f) => !transcendental(f))) return productKind(n);
    if (withX.length === 1) return chainKind(withX[0]);
    return null;
  }
  const arg = inner(n);
  if ((isExp(n) || isCall(n, ["ln"])) && arg && !isX(arg) && has(arg, isX)) return chainKind(n);
  if (n.t === "pow" && n.e.t === "num" && n.b.t === "add" && has(n.b, isX)) return "kjerne-potens";
  return null;
}

/** The board's task text (its `oppgave` field), or "". */
function taskOf(state: BoardState): string {
  const field = state.fields.find((f) => f.kind === "ferdig" && f.view.kind === "oppgave");
  return field?.kind === "ferdig" && field.view.kind === "oppgave" ? field.view.text : "";
}

/** Where a gap is (its secrets): its field and its line's id (`r.3`, the third line), answered or not. */
export type GapPlace = Pick<BoardSecrets["gaps"][string], "field" | "line">;

/**
 * The template of the task on the board. `gap`: where the gap whose answer finished the task is. The task is read from
 * that gap first: a limit in its line (or near it in its field) decides on its own, hole task or nothing, and else its
 * field's rule, function or equation; so an earlier task still on the board can't decide it. Only when that field says
 * nothing is the whole board read (the graph, the sign chart, the roles).
 */
export async function detectTemplate(state: BoardState, cas: Cas, gap?: GapPlace): Promise<Detected | null> {
  const own = gap ? state.fields.find((f) => f.id === gap.field) : undefined;
  if (own && isLineField(own)) {
    const limit = limitIn(state, own, Number(gap!.line.split(".").at(-1)) - 1);
    if (limit !== undefined) return holeTask(state, limit, cas, own);
    const found = detectIn(state, [own], false);
    if (found) return found;
    // The gap's field has no limit: an earlier limit on the board (its substitution, its lines) comes after the graph,
    // the sign chart and the roles, so a tangent answered beside an old hole task stays a tangent.
    const wide = detectIn(state, state.fields, true);
    if (wide) return wide;
  }
  const limit = state.fields.some((f) => f.kind === "ferdig" && f.view.kind === "fortegnslinje") ? undefined : limitOnBoard(state);
  if (limit !== undefined) return holeTask(state, limit, cas);
  return detectIn(state, state.fields, true);
}

// --- a limit task --------------------------------------------------------------------------------------------------

/** A limit on the board: what it is of and where x goes; null for one no template makes (one-sided). */
type Limit = { of: CasNode; at: CasNode } | null;

type Field = BoardState["fields"][number];
type LineField = Extract<Field, { lines: unknown }>;

const namesOf = (state: BoardState) => new Set(state.roles.map((r) => r.name.replace(/'$/, "")));

/** The first limit(E, x, a) in a line, read from its tree (`limit (` with a space too); undefined when it has none. */
function limitOfLine(source: string, names: ReadonlySet<string>): Limit | undefined {
  const parsed = parseLine(source, { gap: true, names });
  if (!parsed.ok) return undefined;
  for (const call of walk(parsed.line.node)) {
    if (call.t !== "call" || !isLimit(call)) continue;
    return call.args.length === 3 ? { of: call.args[0], at: call.args[2] } : null;
  }
  return undefined;
}

/** The limit of code's substitution made last (activeSubstitution); null when it is one-sided or doesn't read. */
function substitutionLimit(state: BoardState): Limit | undefined {
  const s = activeSubstitution(state);
  if (!s) return undefined;
  const [of, at] = [parseExpr(s.expr), parseExpr(s.at)];
  return s.direction === 0 && of.ok && at.ok ? { of: of.node, at: at.node } : null;
}

/**
 * The limit of the task the gap in line `at` (its index) belongs to, in its field: the gap's own line, else the nearest
 * limit line before it (lim … = lim … = □), else after it, else the substitution the field holds. Undefined when the
 * field has no limit.
 */
function limitIn(state: BoardState, field: LineField, at: number): Limit | undefined {
  const names = namesOf(state);
  const order = [...field.lines.slice(0, at + 1).reverse(), ...field.lines.slice(at + 1)];
  for (const line of order) {
    if (line.source === null || line.subst) continue;
    const limit = limitOfLine(line.source, names);
    if (limit !== undefined) return limit;
  }
  if (!field.lines.some((l) => l.subst)) return undefined;
  return activeSubstitution(state)?.field === field.id ? substitutionLimit(state) : null;
}

/** The limit task on the whole board: the substitution made last, else the last limit line, else a graph's hole. */
function limitOnBoard(state: BoardState): Limit | undefined {
  const fromSubstitution = substitutionLimit(state);
  if (fromSubstitution !== undefined) return fromSubstitution;
  const names = namesOf(state);
  const sources = state.fields.filter(isLineField).flatMap((f) => f.lines.flatMap((l) => (l.source !== null && !l.subst ? [l.source] : [])));
  for (const source of sources.reverse()) {
    const limit = limitOfLine(source, names);
    if (limit !== undefined) return limit;
  }
  const objects = state.fields.flatMap((f) => (f.kind === "graf" ? f.objects.map((o) => o.def) : []));
  const hole = objects.find((o) => o.type === "hull");
  if (hole?.type !== "hull") return undefined;
  const curve = objects.find((o) => o.type === "funksjon" && o.id === hole.kurve);
  const of = curve?.type === "funksjon" ? parseExpr(curve.uttrykk) : null;
  const at = parseExpr(String(hole.x));
  return of?.ok && at.ok ? { of: of.node, at: at.node } : null;
}

/**
 * Whether a limit is a hole task, by the CAS (holeLimit: exactly 0/0 at a finite point, a finite limit). The board's
 * functions are written out first, the gap's own field's definitions before the rest, then the graphs' curves by
 * their id (limit(g(x),x,2) is g's, f(x+1) is f shifted, f may be drawn only). A limit of what cancelling gave (x + 2)
 * is the substitution's it belongs to, at the same point.
 */
async function holeTask(state: BoardState, limit: Limit, cas: Cas, first?: Field): Promise<Detected | null> {
  if (!limit) return null;
  const fields = first ? [first, ...state.fields.filter((f) => f !== first)] : state.fields;
  const sources = fields.filter(isLineField).flatMap((f) => f.lines.flatMap((l) => (l.source !== null && l.role !== "regel" && !l.gap && !l.subst ? [l.source] : [])));
  const defs = definitions(sources, namesOf(state));
  for (const o of state.fields.flatMap((f) => (f.kind === "graf" ? f.objects.map((g) => g.def) : []))) {
    const curve = o.type === "funksjon" && /^[a-zA-Z]$/.test(o.id) && !defs.has(o.id) ? parseExpr(o.uttrykk) : null;
    if (curve?.ok) defs.set(o.id, curve.node);
  }
  const expanded = expandNames(limit.of, { defs });
  let task: Limit = expanded.ok ? { of: expanded.node, at: limit.at } : null;
  if (task?.of.t !== "div") {
    const s = substitutionLimit(state);
    task = s && toGiac(s.at) === toGiac(limit.at) ? s : null;
  }
  if (task?.of.t !== "div") return null;
  const hole = await holeLimit(task.of.n, task.of.d, task.at, cas);
  return hole ? { template: "grense-hull", key: hole.key } : null;
}

// --- the other templates -------------------------------------------------------------------------------------------

/** The template read from `fields`; `wide`: also from the board's graphs, sign charts and roles. */
function detectIn(state: BoardState, fields: readonly Field[], wide: boolean): Detected | null {
  const names = namesOf(state);
  const lines = fields.filter(isLineField).flatMap((f) => f.lines.filter((l) => l.source !== null).map((l) => ({ ...l, source: l.source! })));
  const rules = lines.filter((l) => l.role === "regel").map((l) => compact(l.source));
  const sources = lines.filter((l) => l.role !== "regel" && !l.gap).map((l) => l.source);
  const role = (name: string) => state.roles.find((r) => r.name === name)?.expr;
  const allGraphs = state.fields.filter((f) => f.kind === "graf");
  const graphs = wide ? allGraphs : [];
  const curve = graphs.flatMap((g) => g.objects).find((o) => o.def.type === "funksjon")?.def;

  // The function the task is about: f(x) = … in a line, else the graph's curve.
  const defs = definitions(sources, names);
  const drawn = curve?.type === "funksjon" ? parseExpr(curve.uttrykk) : null;
  const fn: CasNode | null = defs.values().next().value ?? (drawn?.ok ? drawn.node : null);
  const fnKey = fn ? toGiac(fn) : null;

  // Keyed as the templates key them (templates.ts): a sign chart by what it asks for, a tangent by its point too.
  if (wide && state.fields.some((f) => f.kind === "ferdig" && f.view.kind === "fortegnslinje")) {
    const asks = /bunnpunkt/.test(taskOf(state)) ? "bunnpunktet" : /toppunkt/.test(taskOf(state)) ? "toppunktet" : null;
    return { template: "fortegnslinje", key: fnKey && asks ? `${fnKey}:${asks}` : fnKey };
  }
  // A limit task never gets here (detectTemplate reads it first), so its lines are never read as another task:
  // limit(e^(-x),x,inf)=0 is no exponential equation.
  const objects = graphs.flatMap((g) => g.objects.map((o) => o.def));
  if (objects.some((o) => o.type === "tangent") || rules.some((r) => r.includes("f'(a)"))) {
    // The point, as code computed it (3+0 is 3): where the tangent touches, else the point on the curve.
    const views = allGraphs.flatMap((g) => g.objects.map((o) => o.view));
    const touch = views.find((v) => v.kind === "tangent");
    const point = views.find((v) => v.kind === "punkt" && v.on !== undefined);
    const at = touch?.kind === "tangent" ? touch.through[0] : point?.kind === "punkt" ? point.x : null;
    const x = at === null || !Number.isFinite(at) ? null : String(Math.round(at * 1e9) / 1e9);
    return fnKey ? { template: "tangent", key: x === null ? fnKey : `${fnKey}@${x}` } : null;
  }

  for (const rule of rules) {
    if (rule.includes("(u*v)'") || rule.includes("(v*u)'")) {
      const kind = productKind(fn) ?? productKind(null, `${role("u") ?? ""} ${role("v") ?? ""}`);
      if (kind) return { template: kind, key: fnKey };
    }
    if (rule.includes("(u/v)'")) return { template: "kvotient", key: fnKey };
    if (/indre|ytre/.test(rule)) {
      const kind = (fn && chainKind(fn)) ?? chainKind(null, `${role("ytre") ?? ""} ${rule}`);
      if (kind) return { template: kind, key: fnKey };
    }
    if (rule.includes("ln(e^")) return equationOf(sources, "eksp-likning");
    if (rule.includes("e^(ln(") || rule.includes("e^ln(")) return equationOf(sources, "log-likning");
  }

  // Roles without a rule line: u and v are a product, indre a chain.
  if (wide && role("u") && role("v")) {
    const kind = productKind(fn) ?? productKind(null, `${role("u")} ${role("v")}`);
    if (kind) return { template: kind, key: fnKey };
  }
  if (fn) {
    const kind = shapeKind(fn);
    if (kind) return { template: kind, key: fnKey };
  }
  return equationOf(sources, "eksp-likning", true) ?? equationOf(sources, "log-likning", true);
}

/** The first equation with e^ (or ln) in it: an exponential (or logarithmic) equation. */
function equationOf(sources: readonly string[], template: "eksp-likning" | "log-likning", strict = false): Detected | null {
  for (const source of sources) {
    const parsed = parseLine(source);
    if (!parsed.ok || parsed.line.lead) continue;
    const n = parsed.line.node;
    if (n.t !== "rel" || n.ops.length !== 1 || n.ops[0] !== "=") continue;
    if (n.xs[0].t === "call" && /^[a-zA-Z]$/.test(n.xs[0].name)) continue;
    const exp = has(n, (m) => isExp(m) && Boolean(inner(m) && has(inner(m)!, isX)));
    const log = has(n, (m) => isCall(m, ["ln"]) && has(m, isX));
    if ((template === "eksp-likning" && exp) || (template === "log-likning" && log)) return { template, key: toGiac(n) };
  }
  return strict ? null : { template, key: null };
}
