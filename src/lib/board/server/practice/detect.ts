/**
 * Which practice template a finished task on the board is, read from the board itself: the rule line (role `regel`),
 * the roles, the kinds of fields (a sign chart, a graph with a hole or a tangent), and the function or equation the
 * task is about. Null when nothing fits: then no «Prøv en lignende» is offered.
 */
import { definitions, isLimit } from "../../check";
import { evaluate, parseExpr, parseLine, toGiac, VARIABLE, walk, type CasNode } from "../../expr";
import { activeSubstitution, isLineField, type BoardState } from "../state";
import type { TemplateId } from "./templates";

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

/**
 * The template of the task on the board. `field`: the field of the gap whose answer finished the task. The task is read
 * from that field first (its rule, its function, its equation), so an earlier task still on the board can't decide it;
 * only when that field says nothing is the whole board read (the graph, the sign chart, the roles).
 */
export function detectTemplate(state: BoardState, field?: string): Detected | null {
  const own = field ? state.fields.find((f) => f.id === field && isLineField(f)) : undefined;
  return (own && detectIn(state, [own], false)) || detectIn(state, state.fields, true);
}

/** The template read from `fields`; `wide`: also from the board's graphs, sign charts and roles. */
function detectIn(state: BoardState, fields: readonly BoardState["fields"][number][], wide: boolean): Detected | null {
  const names = new Set(state.roles.map((r) => r.name.replace(/'$/, "")));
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
  const objects = graphs.flatMap((g) => g.objects.map((o) => o.def));
  // A limit task is `grense-hull` when factoring and cancelling removes its hole: a hole in a graph, a limit of 0/0 of a
  // fraction without eˣ or ln in a line (a gap's too), or code's substitution that found one (`innsetting`; on the whole
  // board only the one made last). Keyed by the function, else by the expression the limit is taken of (E3 has no
  // f(x) = … and no graph). Any other limit (at infinity, one-sided, one substituting gives) has no template: nothing is
  // offered, and its lines are never read as another task (limit(e^(-x),x,inf)=0 is no exponential equation).
  const substs = lines.flatMap((l) => (l.subst ? [l.subst] : []));
  const active = wide ? activeSubstitution(state) : null;
  const subst = wide ? substs.find((s) => active && s.expr === active.expr && s.at === active.at) : substs.at(-1);
  const fromSubst = subst?.case === "0/0" ? parseExpr(subst.expr) : null;
  const hole = holeLimitOf(lines.filter((l) => !l.subst).map((l) => l.source), names, fn) ?? (fromSubst?.ok && !transcendental(fromSubst.node) ? fromSubst.node : null);
  if (objects.some((o) => o.type === "hull") || hole) {
    const key = fnKey ?? (hole ? toGiac(hole) : null);
    return key ? { template: "grense-hull", key } : null;
  }
  if (subst || lines.some((l) => l.source.includes("limit("))) return null;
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

/**
 * The expression of the first two-sided limit(E, x, a) in the lines whose numerator and denominator are both 0 at the
 * finite point a (limit(f(x),x,a) reads f from the board). Only which kind of task it is: the variants' numbers are the
 * CAS's (templates.ts).
 */
function holeLimitOf(sources: readonly string[], names: ReadonlySet<string>, fn: CasNode | null): CasNode | null {
  for (const source of sources) {
    if (!source.includes("limit(")) continue;
    const parsed = parseLine(source, { gap: true, names });
    if (!parsed.ok) continue;
    for (const call of walk(parsed.line.node)) {
      if (call.t !== "call" || !isLimit(call) || call.args.length !== 3) continue;
      const of = call.args[0].t === "call" && /^[a-zA-Z]$/.test(call.args[0].name) ? fn : call.args[0];
      const at = evaluate(call.args[2], {});
      if (of?.t !== "div" || transcendental(of) || !Number.isFinite(at)) continue;
      const zero = (n: CasNode) => Math.abs(evaluate(n, { [VARIABLE]: at })) < 1e-9;
      if (zero(of.n) && zero(of.d)) return of;
    }
  }
  return null;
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
