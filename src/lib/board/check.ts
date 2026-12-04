/**
 * Checking steps with the CAS (server only: it needs a Cas, which is Giac on the server). Every step the tutor writes,
 * and every line of the student's work, is checked against the line before it:
 *
 * - `ok`: Giac proves the step holds: the difference simplifies to 0, the equation is a nonzero multiple of the one
 *   before, or (polynomials) the solution sets are shown equal root by root. The board shows ✓.
 * - `feil`: there is a counterexample: a sample point where the values differ, an exact nonzero difference, or a
 *   solution of one line that the other doesn't have (or isn't defined at). The tutor's own step is not shown
 *   (correction round); the student's line is ringed in the focus colour.
 * - `uavklart`: anything else. Agreement at sample points is never proof. Shown without ✓.
 *
 * Roles and the board's functions are written out first, so the checks see what the CAS sees (u = x makes u = 0 an
 * equation in x). A derivative is the CAS's, and only of elementary functions (not abs or floor), whose derivative is
 * defined where its formula is.
 *
 * Giac simplifies before it substitutes (x²/x is x), so where a line is defined is read from the line as written
 * (`restrictions`): a denominator is nonzero, a logarithm's argument positive, a square root's nonnegative; a constant
 * condition that fails (0 ≠ 0) makes the line undefined (`feil`). Two lines with the same value are `ok` on the same
 * domain; where only zeros of polynomial denominators differ (a complete list), with a note ((x²−4)/(x−2) = x + 2 for
 * x ≠ 2); otherwise `uavklart`. Vectors are compared component by component.
 */
import { casList, giac, parseList, toFloat, type Cas, type CasText } from "./cas";
import { GAP_NAME, VARIABLE, expandNames, numberNode, freeNames, keyOf, mapChildren, parseExpr, parseLine, rationalExponent, replaceVariable, toCas, toGiac, walk, type CasEnv, type CasNode, type Definitions } from "./expr";
import { parseCas } from "@/lib/math/cas-latex";
import type { Role } from "./roles";

export type StepStatus = "ok" | "feil" | "uavklart";

export type StepCheck = {
  status: StepStatus;
  /** Why, in Norwegian: what the tutor is told in a correction round. */
  detail: string;
  /** Values the step is only true without (Giac text, «2» for x ≠ 2): the board writes «for x ≠ 2» by the ✓. */
  domain?: { variable: string; excluded: string[] };
};

const SAMPLES = [0.37, 1.73, 2.91, -1.31, 4.7, 7.3, -3.9];

const okay = (detail: string, domain?: StepCheck["domain"]): StepCheck => ({ status: "ok", detail, ...(domain && domain.excluded.length ? { domain } : {}) });
const wrong = (detail: string): StepCheck => ({ status: "feil", detail });
const unclear = (detail: string): StepCheck => ({ status: "uavklart", detail });

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const fmt = (v: number) => String(Number(v.toPrecision(10))).replace(".", ",");

type Context = { cas: Cas; env: CasEnv };

async function call(ctx: Context, text: CasText): Promise<string | null> {
  const res = await ctx.cas(text);
  return res.ok ? res.output.trim() : null;
}

async function callList(ctx: Context, items: CasText[]): Promise<string[] | null> {
  if (!items.length) return [];
  const out = await call(ctx, casList(items));
  const list = out === null ? null : parseList(out);
  return list && list.length === items.length ? list : null;
}

/** Giac's answer as a constant tree it can be sent back as (a root, a derivative), or null. */
function fromGiac(output: string): CasNode | null {
  if (/undef|infinity|rootof|\?/i.test(output)) return null;
  return parseCas(output);
}

/** Whether Giac's text is an exact number: no decimal point, no letters but the constants, not complex. */
function exactConstant(output: string): CasNode | null {
  const n = fromGiac(output);
  if (!n || output.includes(".") || freeNames(n).size || n.t === "list" || n.t === "rel" || n.t === "logic") return null;
  for (const node of walk(n)) if (node.t === "sym" && node.name === "i") return null;
  return n;
}

// --- where a line is defined ---------------------------------------------------------------------------------------

type Restriction = { kind: "≠0" | ">0" | "≥0"; node: CasNode; key: string };

const hasVariable = (n: CasNode) => freeNames(n).size > 0;

const DEFINED_EVERYWHERE = new Set(["sin", "cos", "exp", "atan", "arctan", "sinh", "cosh", "tanh", "abs", "floor", "ceil", "norm", "dot"]);
const POSITIVE_ARGUMENT = new Set(["ln", "log", "lg", "log10"]);

/**
 * Where a tree is defined, read from the tree as written (after roles and functions are written out): the conditions
 * on its subexpressions, constant ones included (0 ≠ 0 means the line is not defined at all). A product is nonzero
 * when each factor is, so (x−2)·2 ≠ 0 is x − 2 ≠ 0. Null when the tree holds something whose domain this doesn't know
 * (tan, arcsin, a limit with a variable in it, a derivative left unresolved).
 */
function restrictions(n: CasNode): Restriction[] | null {
  const out = new Map<string, Restriction>();
  const put = (kind: Restriction["kind"], raw: CasNode) => {
    // 2x > 0 is x > 0: a positive constant factor or divisor changes no sign, so ln(2x) and ln(x) share a domain.
    const node = kind === "≠0" ? raw : positivePart(raw);
    out.set(`${kind}${keyOf(node)}`, { kind, node, key: `${kind}${keyOf(node)}` });
  };
  const nonzero = (m: CasNode): void => {
    if (m.t === "mul") m.factors.forEach(nonzero);
    else if (m.t === "neg") nonzero(m.x);
    else if (m.t === "pow" && m.e.t === "num" && /^[1-9]\d*$/.test(m.e.text)) nonzero(m.b);
    else if (hasVariable(m) || m.t !== "num" || Number(m.text) === 0) put("≠0", m);
  };
  const visit = (m: CasNode): boolean => {
    const all = (...xs: CasNode[]) => xs.every(visit);
    switch (m.t) {
      case "num":
        return true;
      case "sym":
        return m.primes === 0;
      case "div":
        nonzero(m.d);
        return all(m.n, m.d);
      case "pow": {
        if (m.b.t === "sym" && m.b.name === "e") return all(m.e);
        const r = rationalExponent(m.e);
        if (r) {
          // 0⁰ and 0 to a negative power are undefined; an even root needs a base ≥ 0; an odd root (surd) doesn't.
          if (r.p <= 0) nonzero(m.b);
          if (r.q % 2 === 0) put("≥0", m.b);
          return all(m.b);
        }
        if (!hasVariable(m.e)) {
          // A constant exponent that isn't a fraction (π, √2): a base ≥ 0 when it is positive, > 0 when negative.
          if (positive(m.e)) put("≥0", m.b);
          else if (m.e.t === "neg" && positive(m.e.x)) put(">0", m.b);
          else return false;
          return all(m.b, m.e);
        }
        // A variable exponent: the base must be positive.
        if (hasVariable(m.b)) put(">0", m.b);
        else if (!(m.b.t === "num" || (m.b.t === "sym" && m.b.name === "pi"))) return false;
        return all(m.b, m.e);
      }
      case "call": {
        if (m.primes) return false;
        // A limit binds its variable: its value is a constant, defined when the limit exists (the CAS finds that).
        if (isLimit(m)) return true;
        if (POSITIVE_ARGUMENT.has(m.name) && m.args.length === 1) put(">0", m.args[0]);
        else if (m.name === "sqrt" && m.args.length === 1) put("≥0", m.args[0]);
        else if ((m.name === "nthroot" || m.name === "surd") && m.args.length === 2) {
          const k = m.args[1];
          if (!(k.t === "num" && /^\d+$/.test(k.text) && Number(k.text) % 2 === 1)) put("≥0", m.args[0]);
        } else if (!DEFINED_EVERYWHERE.has(m.name) && hasVariable(m)) return false;
        return all(...m.args);
      }
      case "fact":
        return !hasVariable(m.x) && all(m.x);
      case "rel":
      case "logic":
        return all(...m.xs);
      case "add":
        return all(...m.terms.map((t) => t.x));
      case "mul":
        return all(...m.factors);
      case "neg":
        return all(m.x);
      case "list":
        return all(...m.items);
      default:
        return false;
    }
  };
  return visit(n) ? [...out.values()] : null;
}

/** limit(E, x, a), with x the variable it binds. */
export function isLimit(n: CasNode): boolean {
  return n.t === "call" && n.name === "limit" && n.primes === 0 && n.args.length >= 3 && n.args.length <= 4 && n.args[1].t === "sym" && n.args[1].name === VARIABLE;
}

/** A tree without its positive constant factors and divisors (when something else is left): 2x/3 is x. */
function positivePart(m: CasNode): CasNode {
  const positive = (f: CasNode) => f.t === "num" && Number(f.text) > 0;
  if (m.t === "mul") {
    const rest = m.factors.filter((f) => !positive(f));
    if (!rest.length || rest.length === m.factors.length) return m;
    return rest.length === 1 ? positivePart(rest[0]) : { t: "mul", factors: rest };
  }
  if (m.t === "div" && positive(m.d) && hasVariable(m.n)) return positivePart(m.n);
  return m;
}

/** Whether every condition in `rs` follows from those in `on` (the same, or x > 0 giving x ≠ 0 and x ≥ 0). */
function implied(rs: Restriction[], on: Restriction[]): boolean {
  return rs.every((r) =>
    on.some((s) => s.key === r.key || (s.kind === ">0" && r.kind !== ">0" && keyOf(s.node) === keyOf(r.node))),
  );
}

/**
 * Whether a tree with these restrictions is defined at v = z (exact Giac text): true, false, or null when Giac can't
 * tell. Every restriction is substituted on its own, so Giac's simplification can't hide a zero denominator.
 */
async function definedAt(rs: Restriction[], v: string, z: CasText, ctx: Context): Promise<boolean | null> {
  if (!rs.length) return true;
  const exprs = rs.map((r) => toCas(r.node));
  const V = toCas({ t: "sym", name: v, primes: 0 });
  if (exprs.some((e) => !e.ok) || !V.ok) return null;
  const texts = exprs.map((e) => (e as { text: CasText }).text);
  const items = texts.flatMap((t) => [giac`simplify(subst(${t},${V.text}=${z}))`, giac`evalf(subst(${t},${V.text}=${z}),15)`]);
  const values = await callList(ctx, items);
  if (!values) return null;
  let unknown = false;
  for (const [i, r] of rs.entries()) {
    const exact = values[2 * i];
    const f = toFloat(values[2 * i + 1]);
    if (/undef|infinity/.test(exact)) return false;
    if (exact === "0") {
      if (r.kind !== "≥0") return false;
      continue;
    }
    if (f === null || Math.abs(f) < 1e-12) {
      unknown = true;
      continue;
    }
    if (r.kind !== "≠0" && f < 0) return false;
  }
  return unknown ? null : true;
}

/** The restrictions that hold no variable, checked once: false when the tree is not defined at all (0 ≠ 0). */
async function constantsHold(rs: Restriction[], ctx: Context): Promise<boolean | null> {
  const constant = rs.filter((r) => !hasVariable(r.node));
  return constant.length ? definedAt(constant, VARIABLE, giac`0`, ctx) : true;
}

/**
 * Where two lines with the same value differ in being defined: the zeros of denominators only one of them has. The
 * values where exactly one is defined are returned (the note «for x ≠ 2»); null when the list can't be shown to be
 * complete (only polynomial denominators have all their real zeros found by solve; sin x = 0 has infinitely many).
 */
async function domainDifference(ra: Restriction[], rb: Restriction[], vars: string[], ctx: Context): Promise<string[] | null> {
  const keysA = new Set(ra.map((r) => r.key));
  const keysB = new Set(rb.map((r) => r.key));
  const differing = [...ra.filter((r) => !keysB.has(r.key)), ...rb.filter((r) => !keysA.has(r.key))];
  if (!differing.length) return [];
  if (vars.length !== 1 || differing.some((r) => r.kind !== "≠0" || !isPolynomial(r.node))) return null;
  const v = vars[0];
  const V = toCas({ t: "sym", name: v, primes: 0 });
  const exprs = differing.map((r) => toCas(r.node));
  if (!V.ok || exprs.some((e) => !e.ok)) return null;
  const solved = await callList(ctx, exprs.map((e) => giac`solve(${(e as { text: CasText }).text}=0,${V.text})`));
  if (!solved) return null;
  const zeros = new Map<string, CasText>();
  for (const list of solved) {
    const items = parseList(list);
    if (!items) return null;
    for (const z of items) {
      const node = exactConstant(z);
      const text = node && toCas(node);
      if (!text?.ok) return null;
      zeros.set(z, text.text);
    }
  }
  const excluded: string[] = [];
  for (const [z, text] of zeros) {
    const [da, db] = [await definedAt(ra, v, text, ctx), await definedAt(rb, v, text, ctx)];
    if (da === null || db === null) return null;
    if (da !== db) excluded.push(z);
  }
  return excluded;
}

// --- writing out roles, functions and derivatives -----------------------------------------------------------------

/** Functions whose derivative's natural domain is the derivative's true domain (not abs at 0, not floor). */
const DIFFERENTIABLE = new Set(["exp", "ln", "log", "lg", "log10", "sin", "cos", "sqrt", "nthroot", "surd"]);

function differentiable(n: CasNode): boolean {
  for (const m of walk(n)) {
    if (m.t === "call" && (m.primes || !DIFFERENTIABLE.has(m.name))) return false;
    if (m.t === "sym" && m.primes) return false;
    if (!["num", "sym", "add", "neg", "mul", "div", "pow", "call"].includes(m.t)) return false;
  }
  return true;
}

class Undecided extends Error {}

/** A line made ready for the CAS: roles and functions written out, derivatives computed, with their domains. */
type Prepared = { node: CasNode; extra: Restriction[] };

const restricted = (r: Restriction, arg: CasNode): Restriction => {
  const node = replaceVariable(r.node, arg);
  return { kind: r.kind, node, key: `${r.kind}${keyOf(node)}` };
};

/**
 * Writes out roles and the board's functions (expandNames), then replaces each derivative ((E)′, f′(a)) by the CAS's
 * derivative. A derivative is only taken of an elementary function (DIFFERENTIABLE), and where the function is
 * defined is kept (`extra`), since the derivative exists only there.
 */
async function prepare(n: CasNode, ctx: Context): Promise<{ ok: true; p: Prepared } | { ok: false; message: string }> {
  const expanded = expandNames(n, ctx.env);
  if (!expanded.ok) return expanded;
  const extra: Restriction[] = [];
  const derivative = async (e: CasNode, times: number): Promise<{ node: CasNode; rs: Restriction[] }> => {
    if (!differentiable(e)) throw new Undecided(`den deriverte av ${toGiac(e)} kan ikke sjekkes`);
    const rs = restrictions(e);
    if (!rs) throw new Undecided(`koden vet ikke hvor ${toGiac(e)} er definert`);
    let node = e;
    for (let i = 0; i < times; i++) {
      const text = toCas(node);
      if (!text.ok) throw new Undecided(text.message);
      const res = await call(ctx, giac`diff(${text.text},${VARIABLE as CasText})`);
      const parsed = res === null ? null : fromGiac(res);
      if (!parsed || !toCas(parsed).ok) throw new Undecided("Giac kunne ikke derivere");
      node = parsed;
    }
    return { node, rs };
  };
  const resolve = async (m: CasNode): Promise<CasNode> => {
    if (m.t === "prime") {
      const d = await derivative(await resolve(m.x), m.n);
      extra.push(...d.rs);
      return d.node;
    }
    if (m.t === "call" && m.primes > 0) {
      const body = ctx.env.defs?.get(m.name);
      if (!body || m.args.length !== 1) throw new Undecided(`${m.name}' er ikke definert`);
      const expandedBody = expandNames(body, { defs: ctx.env.defs });
      if (!expandedBody.ok) throw new Undecided(expandedBody.message);
      const arg = await resolve(m.args[0]);
      const d = await derivative(expandedBody.node, m.primes);
      // The function's domain at the argument, not at x.
      extra.push(...d.rs.map((r) => restricted(r, arg)));
      return replaceVariable(d.node, arg);
    }
    // mapChildren's own order, which also reaches nodes children() leaves out (the e of eˣ).
    const kids: CasNode[] = [];
    mapChildren(m, (c) => (kids.push(c), c));
    const parts: CasNode[] = [];
    for (const c of kids) parts.push(await resolve(c));
    let i = 0;
    return mapChildren(m, () => parts[i++]);
  };
  try {
    return { ok: true, p: { node: await resolve(expanded.node), extra } };
  } catch (error) {
    if (error instanceof Undecided) return { ok: false, message: error.message };
    throw error;
  }
}

/** A line's restrictions after preparing: its own and its derivatives' functions', or null when unknown. */
function domainOf(p: Prepared): Restriction[] | null {
  const own = restrictions(p.node);
  if (!own) return null;
  return [...new Map([...own, ...p.extra].map((r) => [r.key, r])).values()];
}

// --- equal value ---------------------------------------------------------------------------------------------------

/**
 * A counterexample at sample points, where both trees are defined: a feil, or null when the values agree (which
 * proves nothing).
 */
async function counterexample(a: CasText, b: CasText, conditions: Restriction[], vars: string[], ctx: Context): Promise<StepCheck | null> {
  const points = vars.length ? SAMPLES.map((_, k) => vars.map((__, j) => SAMPLES[(k + j * 2) % SAMPLES.length])) : [[]];
  const conds = conditions.map((r) => toCas(r.node)).filter((c): c is { ok: true; text: CasText } => c.ok).map((c) => c.text);
  if (conds.length !== conditions.length) return null;
  const names = vars.map((v) => toCas({ t: "sym", name: v, primes: 0 })).filter((c): c is { ok: true; text: CasText } => c.ok).map((c) => c.text);
  if (names.length !== vars.length) return null;
  const at = (e: CasText, p: number[]) => (vars.length ? giac`evalf(subst(${e},${casList(names)},${casList(p.map((x) => giac`${x}`))}),15)` : giac`evalf(${e},15)`);
  const per = 2 + conds.length;
  const values = await callList(ctx, points.flatMap((p) => [at(a, p), at(b, p), ...conds.map((c) => at(c, p))]));
  if (!values) return null;
  for (const [k, p] of points.entries()) {
    const va = toFloat(values[per * k]);
    const vb = toFloat(values[per * k + 1]);
    if (va === null || vb === null) continue;
    const definedHere = conditions.every((r, j) => {
      const c = toFloat(values[per * k + 2 + j]);
      return c !== null && (r.kind === "≠0" ? Math.abs(c) > 1e-9 : r.kind === ">0" ? c > 1e-9 : c >= 0);
    });
    if (!definedHere || close(va, vb)) continue;
    const where = vars.length ? ` for ${vars.map((v, j) => `${v} = ${fmt(p[j])}`).join(", ")}` : "";
    return wrong(`ulike verdier${where}: ${fmt(va)} mot ${fmt(vb)}`);
  }
  return null;
}

/** Whether two prepared expressions have the same value, proved by the CAS on the domain both are defined on. */
async function samePrepared(
  pa: Prepared,
  pb: Prepared,
  labels: [string, string],
  ctx: Context,
  onDomain?: Restriction[] | null,
): Promise<StepCheck> {
  const [a, b] = [pa.node, pb.node];
  // Vectors: component by component.
  if (a.t === "list" || b.t === "list") {
    if (a.t !== "list" || b.t !== "list") return unclear("en vektor og et tall sammenlignes ikke");
    if (a.items.length !== b.items.length) return wrong(`ulikt antall komponenter (${a.items.length} mot ${b.items.length})`);
    const checks: StepCheck[] = [];
    for (const [i, item] of a.items.entries()) {
      const check = await samePrepared({ node: item, extra: pa.extra }, { node: b.items[i], extra: pb.extra }, labels, ctx, onDomain);
      if (check.status === "feil") return wrong(`komponent ${i + 1}: ${check.detail}`);
      checks.push(check);
    }
    return checks.find((c) => c.status === "uavklart") ?? okay("like komponent for komponent");
  }
  const ra = domainOf(pa);
  const rb = domainOf(pb);
  for (const [rs, label] of [
    [ra, labels[0]],
    [rb, labels[1]],
  ] as const) {
    if (!rs) continue;
    const holds = await constantsHold(rs, ctx);
    if (holds === false) return wrong(`${label} er ikke definert`);
    if (holds === null) return unclear(`koden kan ikke avgjøre om ${label} er definert`);
  }
  const A = toCas(a);
  if (!A.ok) return unclear(A.message);
  const B = toCas(b);
  if (!B.ok) return unclear(B.message);
  const vars = [...new Set([...freeNames(a), ...freeNames(b)])];
  const variable = (rs: Restriction[] | null) => rs && rs.filter((r) => hasVariable(r.node));
  const [va, vb] = [variable(ra), variable(rb)];
  const [simplified, normalised] = (await callList(ctx, [giac`simplify(${A.text}-(${B.text}))`, giac`normal(${A.text}-(${B.text}))`])) ?? [];
  if (simplified === "0" || normalised === "0") {
    if (!va || !vb) return unclear("Giac forenkler differansen til 0, men det er uklart hvor linjene er definert");
    // f(x) = A and f'(x) = A claim the value where the left side is defined: A may be defined for more x (ln x has
    // the derivative 1/x, on x > 0).
    if (onDomain && implied(va, onDomain) && implied(vb, onDomain)) return okay("Giac forenkler differansen til 0 der venstresiden er definert");
    const excluded = await domainDifference(va, vb, vars, ctx);
    if (excluded === null) return unclear("Giac forenkler differansen til 0, men linjene kan være definert for ulike verdier");
    return excluded.length
      ? okay(`Giac forenkler differansen til 0, for ${vars[0]} ≠ ${excluded.join(", ")}`, { variable: vars[0], excluded })
      : okay("Giac forenkler differansen til 0");
  }
  // An exact nonzero constant difference is a counterexample everywhere both are defined.
  const constant = simplified !== undefined ? exactConstant(simplified) : null;
  if (constant && va && vb && !va.length && !vb.length) return wrong(`differansen er ${simplified}, ikke 0`);
  const found = await counterexample(A.text, B.text, [...(va ?? []), ...(vb ?? [])], vars, ctx);
  return found ?? unclear("like i prøvepunktene, men Giac kan ikke vise at de er like");
}

/** Whether two expressions have the same value (roles, functions and derivatives written out first). */
async function sameValue(a: CasNode, b: CasNode, ctx: Context, onDomain?: Restriction[] | null): Promise<StepCheck> {
  const pa = await prepare(a, ctx);
  if (!pa.ok) return unclear(pa.message);
  const pb = await prepare(b, ctx);
  if (!pb.ok) return unclear(pb.message);
  return samePrepared(pa.p, pb.p, [toGiac(a), toGiac(b)], ctx, onDomain);
}

/**
 * Each pair of neighbouring sides has the same value; checked one pair at a time, stopping at a counterexample. With
 * `onLeft` (f(x) = A = B), the claim is on the domain of the left side: every side must be defined there.
 */
async function valueChain(sides: CasNode[], ctx: Context, onLeft = false): Promise<StepCheck> {
  let onDomain: Restriction[] | null | undefined;
  if (onLeft) {
    const left = await prepare(sides[0], ctx);
    onDomain = left.ok ? domainOf(left.p)?.filter((r) => hasVariable(r.node)) : null;
  }
  const checks: StepCheck[] = [];
  for (let i = 1; i < sides.length; i++) {
    const check = await sameValue(sides[i - 1], sides[i], ctx, onDomain);
    if (check.status === "feil") return check;
    checks.push(check);
  }
  const open = checks.find((c) => c.status === "uavklart");
  if (open) return open;
  const excluded = [...new Set(checks.flatMap((c) => c.domain?.excluded ?? []))];
  const variable = checks.find((c) => c.domain)?.domain?.variable ?? VARIABLE;
  return okay(checks.map((c) => c.detail).join("; "), excluded.length ? { variable, excluded } : undefined);
}

// --- equations -----------------------------------------------------------------------------------------------------

/** An equation, or «x = a or x = b», as one bracketed expression that is zero exactly where it holds. */
function zeroForm(n: CasNode, env: CasEnv): CasText | null {
  if (n.t === "rel" && n.xs.length === 2 && isEquality(n)) {
    const [l, r] = n.xs.map((x) => toCas(x, env));
    return l.ok && r.ok ? giac`(${l.text}-(${r.text}))` : null;
  }
  if (n.t === "logic" && n.ops.every((op) => op === "or")) {
    const parts = n.xs.map((x) => zeroForm(x, env));
    return parts.every((p): p is CasText => p !== null) ? (`(${parts.join("*")})` as CasText) : null;
  }
  return null;
}

/** Whether a tree is a polynomial in its variables (so solve finds all its real roots). */
function isPolynomial(n: CasNode): boolean {
  if (!hasVariable(n)) return n.t !== "call" || !n.args.some(hasVariable);
  switch (n.t) {
    case "sym":
      return n.primes === 0;
    case "add":
      return n.terms.every((t) => isPolynomial(t.x));
    case "mul":
      return n.factors.every(isPolynomial);
    case "neg":
      return isPolynomial(n.x);
    case "div":
      return !hasVariable(n.d) && isPolynomial(n.n);
    case "pow":
      return n.e.t === "num" && /^\d+$/.test(n.e.text) && isPolynomial(n.b);
    case "rel":
    case "logic":
      return n.xs.every(isPolynomial);
    default:
      return false;
  }
}

type Satisfied = boolean | null;

/** Whether v = r makes a zero form zero: exactly, or a clear numeric miss; null when Giac can't tell. */
async function satisfies(form: CasText, v: CasText, r: CasText, ctx: Context): Promise<Satisfied> {
  const [exact, approx] = (await callList(ctx, [giac`simplify(subst(${form},${v}=${r}))`, giac`evalf(subst(${form},${v}=${r}),15)`])) ?? [];
  if (exact === "0") return true;
  if (exact !== undefined && exactConstant(exact)) return false;
  const f = approx !== undefined ? toFloat(approx) : null;
  return f !== null && Math.abs(f) > 1e-6 ? false : null;
}

/** Whether a tree is positive for every x it is defined at, read from its form: 5, eˣ, x² + 1, √2·eˣ. */
function positive(n: CasNode): boolean {
  switch (n.t) {
    case "num":
      return Number(n.text) > 0;
    case "sym":
      return n.name === "e" || n.name === "pi";
    case "pow":
      return (n.b.t === "sym" && n.b.name === "e") || positive(n.b);
    case "call":
      return n.args.length === 1 && (n.name === "exp" || (n.name === "sqrt" && positive(n.args[0])));
    case "mul":
      return n.factors.every(positive);
    case "div":
      return positive(n.n) && positive(n.d);
    case "add":
      return n.terms.every((t) => !t.minus && nonnegative(t.x)) && n.terms.some((t) => positive(t.x));
    default:
      return false;
  }
}

/** Whether a tree is never negative, read from its form: x², |x|, √x, and positive trees. */
function nonnegative(n: CasNode): boolean {
  if (positive(n)) return true;
  if (n.t === "pow") return n.e.t === "num" && /^\d*[02468]$/.test(n.e.text);
  if (n.t === "call") return (n.name === "abs" || n.name === "sqrt") && n.args.length === 1;
  if (n.t === "mul") return n.factors.every(nonnegative);
  if (n.t === "add") return n.terms.every((t) => !t.minus && nonnegative(t.x));
  return false;
}

/**
 * The next equation is an injective function applied to both sides of the one before: exp of both sides, or ln of
 * both when both sides are positive for every x. Then the solutions are the same where both are defined; when the next
 * is defined for more x, its own (polynomial, so complete) roots must lie where the one before is defined.
 */
async function injectiveStep(
  prev: CasNode,
  next: CasNode,
  ra: Restriction[] | null,
  rb: Restriction[] | null,
  sameDomain: boolean,
  ctx: Context,
): Promise<StepCheck | null> {
  if (!isEquality(prev) || !isEquality(next) || prev.xs.length !== 2 || next.xs.length !== 2) return null;
  const sides = [...prev.xs, ...next.xs].map((x) => toCas(x));
  if (sides.some((t) => !t.ok)) return null;
  const [L, R, L2, R2] = sides.map((t) => (t as { text: CasText }).text);
  const maps = [
    { name: "eksponentialfunksjonen", usable: true, of: (t: CasText) => giac`exp(${t})` },
    { name: "ln", usable: positive(prev.xs[0]) && positive(prev.xs[1]), of: (t: CasText) => giac`ln(${t})` },
  ];
  for (const g of maps.filter((m) => m.usable)) {
    const v = await callList(ctx, [giac`simplify(${g.of(L)}-(${L2}))`, giac`simplify(${g.of(R)}-(${R2}))`, giac`simplify(${g.of(L)}-(${R2}))`, giac`simplify(${g.of(R)}-(${L2}))`]);
    if (!v || !((v[0] === "0" && v[1] === "0") || (v[2] === "0" && v[3] === "0"))) continue;
    const detail = `${g.name} av begge sider`;
    if (sameDomain) return okay(detail);
    const vars = [...freeNames(next)];
    const form = zeroForm(next, {});
    if (!ra || !rb || !implied(rb, ra) || !isPolynomial(next) || vars.length !== 1 || !form) return null;
    const V = toCas({ t: "sym", name: vars[0], primes: 0 });
    if (!V.ok) return null;
    const solved = await call(ctx, giac`solve(${form}=0,${V.text})`);
    const roots = solved === null ? null : parseList(solved);
    if (!roots) return null;
    for (const root of roots) {
      const node = exactConstant(root);
      const text = node && toCas(node);
      if (!text?.ok || (await definedAt(ra, vars[0], text.text, ctx)) !== true) return null;
    }
    return okay(detail);
  }
  return null;
}

/** Whether the next equation has the same solutions as the one before it. */
async function sameEquation(prevLine: CasNode, nextLine: CasNode, ctx: Context): Promise<StepCheck> {
  // Roles and functions are written out first, so the unknown is the one the CAS sees (u = x makes u = 0 an equation in x).
  const pp = await prepare(prevLine, ctx);
  if (!pp.ok) return unclear(pp.message);
  const pn = await prepare(nextLine, ctx);
  if (!pn.ok) return unclear(pn.message);
  const [prev, next] = [pp.p.node, pn.p.node];
  const domains = [domainOf(pp.p), domainOf(pn.p)];
  for (const [i, rs] of domains.entries()) {
    if (!rs) continue;
    const holds = await constantsHold(rs, ctx);
    const label = toGiac(i === 0 ? prevLine : nextLine);
    if (holds === false) return wrong(`${label} er ikke definert`);
    if (holds === null) return unclear(`koden kan ikke avgjøre om ${label} er definert`);
  }
  const [ra, rb] = domains.map((rs) => rs && rs.filter((r) => hasVariable(r.node)));
  const a = zeroForm(prev, {});
  const b = zeroForm(next, {});
  if (!a || !b) {
    const why = [prev, next].map((n) => (n.t === "rel" ? n.xs.map((x) => toCas(x)) : [])).flat().find((r) => !r.ok);
    return unclear(why && !why.ok ? why.message : "ulikheter og blandede utsagn sjekkes ikke ennå");
  }
  const sameDomain = !!ra && !!rb && ra.length === rb.length && ra.every((r) => rb.some((s) => s.key === r.key));
  const [diff, ratio, ratioValue] = (await callList(ctx, [giac`simplify(${a}-${b})`, giac`simplify(${a}/${b})`, giac`evalf(simplify(${a}/${b}),15)`])) ?? [];
  if (sameDomain && diff === "0") return okay("samme likning");
  const r = ratioValue !== undefined ? toFloat(ratioValue) : null;
  if (sameDomain && ratio !== undefined && fromGiac(ratio) && !freeNames(fromGiac(ratio)!).size && r !== null && r !== 0) {
    return okay(`samme likning ganget med ${ratio}`);
  }
  const injective = await injectiveStep(prev, next, ra, rb, sameDomain, ctx);
  if (injective) return injective;
  const vars = [...new Set([...freeNames(prev), ...freeNames(next)])];
  if (vars.length !== 1) return unclear(`likning med ${vars.length} ukjente`);
  const v = vars[0];
  const V = toCas({ t: "sym", name: v, primes: 0 });
  if (!V.ok) return unclear(V.message);
  const solved = await callList(ctx, [giac`solve(${a}=0,${V.text})`, giac`solve(${b}=0,${V.text})`]);
  const lists = solved?.map(parseList);
  if (!lists || lists.some((l) => !l)) return unclear("Giac løste ikke likningene");
  let exact = true;
  const roots = (list: string[]) =>
    list.flatMap((s) => {
      const node = exactConstant(s) ?? fromGiac(s);
      if (!exactConstant(s)) exact = false;
      const text = node && !freeNames(node).size ? toCas(node) : null;
      return text?.ok ? [{ shown: s, text: text.text }] : [];
    });
  const rootsA = roots(lists[0]!);
  const rootsB = roots(lists[1]!);
  let all = true;
  const sides = [
    { mine: rootsA, myR: ra, other: b, otherR: rb, says: "forrige steg", not: "det nye" },
    { mine: rootsB, myR: rb, other: a, otherR: ra, says: "det nye steget", not: "det forrige" },
  ];
  for (const side of sides) {
    for (const root of side.mine) {
      // Giac solves the simplified equation: a root where this line isn't defined is no solution of it.
      const mine = side.myR ? await definedAt(side.myR, v, root.text, ctx) : null;
      if (mine === false) continue;
      if (mine === null) all = false;
      const there = side.otherR ? await definedAt(side.otherR, v, root.text, ctx) : null;
      if (mine && there === false) return wrong(`${v} = ${root.shown} løser ${side.says}, men ${side.not} er ikke definert der`);
      const sat = await satisfies(side.other, V.text, root.text, ctx);
      if (mine && sat === false) return wrong(`${v} = ${root.shown} løser ${side.says}, men ikke ${side.not}`);
      if (sat !== true || there !== true) all = false;
    }
  }
  // Only for polynomials on the same domain does solve give every real root, so only then is the check a proof.
  if (all && exact && sameDomain && ra!.length === 0 && isPolynomial(prev) && isPolynomial(next)) {
    return okay(`samme løsninger: ${v} = {${rootsA.map((x) => x.shown).join("; ") || "ingen"}}`);
  }
  return unclear("Giac finner ingen løsning som skiller likningene, men kan ikke vise at løsningene er de samme");
}

// --- the step ------------------------------------------------------------------------------------------------------

/** The functions a field's earlier lines define: f(x) = … with a one-letter name and x as its argument. */
export function definitions(sources: readonly string[], names?: ReadonlySet<string>): Map<string, CasNode> {
  const defs = new Map<string, CasNode>();
  for (const source of sources) {
    const parsed = parseLine(source, { names });
    if (!parsed.ok || parsed.line.lead) continue;
    const n = parsed.line.node;
    if (n.t !== "rel" || n.xs.length !== 2 || n.ops[0] !== "=") continue;
    const [lhs, rhs] = n.xs;
    if (lhs.t !== "call" || lhs.primes || !/^[a-zA-Z]$/.test(lhs.name) || lhs.args.length !== 1) continue;
    const arg = lhs.args[0];
    if (arg.t !== "sym" || arg.name !== VARIABLE || defs.has(lhs.name) || !toCas(rhs, { defs }).ok) continue;
    defs.set(lhs.name, rhs);
  }
  return defs;
}

/** Whether a left side names a function's value: f(x), f'(x), (x²)′. Such a line states a value, not an equation. */
const isApplication = (n: CasNode) => (n.t === "call" && /^[a-zA-Z]$/.test(n.name)) || n.t === "prime";

const isEquality = (n: CasNode): n is Extract<CasNode, { t: "rel" }> => n.t === "rel" && n.ops.every((op) => op === "=" || op === "==");

/** Whether a line is an equation to solve (not a value statement f(x) = …). */
const isEquation = (n: CasNode) => (isEquality(n) && !isApplication(n.xs[0])) || n.t === "logic";

/** The last side of a line: what a continuation («= …») goes on from. */
const lastSide = (n: CasNode) => (n.t === "rel" ? n.xs[n.xs.length - 1] : n);

export type StepOptions = {
  /** Functions defined earlier in the field (definitions()): f'(x) = … is checked against f. */
  defs?: Definitions;
  /** Role names the lines may use. */
  names?: ReadonlySet<string>;
  /** The board's roles: a role name in a line (u, u') stands for its expression when it goes to the CAS. */
  roles?: readonly Role[];
};

function context(cas: Cas, options: StepOptions): Context {
  const roles = new Map((options.roles ?? []).filter((r) => r.wildcards.size === 0).map((r) => [r.name, r.node] as const));
  return { cas, env: { defs: options.defs ?? new Map(), roles } };
}

/**
 * Checks one line against the line before it (null for the first line). What the line claims decides the check:
 *
 * - a continuation «= B»: B has the same value as the previous line's last side;
 * - f(x) = A = B, f'(x) = A, (x²)′ = A: each side has the same value, with f from `defs`; an undefined f is compared
 *   with a previous line that has the same left side;
 * - an equation after an equation: the same solutions (a chain a = b = c after an equation is left undecided);
 * - an expression after an expression: the same value, with a note where only one is defined.
 */
export async function checkStep(prev: string | null, next: string, cas: Cas, options: StepOptions = {}): Promise<StepCheck> {
  const ctx = context(cas, options);
  const parsedNext = parseLine(next, { names: options.names });
  if (!parsedNext.ok) return unclear(parsedNext.message);
  const parsedPrev = prev === null ? null : parseLine(prev, { names: options.names });
  const P = parsedPrev?.ok ? parsedPrev.line.node : null;
  const N = parsedNext.line.node;
  const gap = [...walk(N)].some((m) => m.t === "sym" && m.name === GAP_NAME);
  if (gap) return unclear("linja har en luke");

  // A limit's value is a claim of its own: lim f = L is checked on the limit, whatever the line before it is.
  if (!parsedNext.line.lead && isEquality(N) && isLimit(N.xs[0])) return valueChain(N.xs, ctx);

  if (parsedNext.line.lead) {
    if (!P) return unclear("linja fortsetter ingen linje");
    if (parsedNext.line.lead !== "=" || (N.t === "rel" && !isEquality(N))) return unclear("ulikheter sjekkes ikke ennå");
    return valueChain([lastSide(P), ...(N.t === "rel" ? N.xs : [N])], ctx);
  }
  if (N.t === "rel") {
    if (!isEquality(N)) return unclear("ulikheter sjekkes ikke ennå");
    const lhs = N.xs[0];
    if (isApplication(lhs)) {
      if (toCas(lhs, ctx.env).ok) return valueChain(N.xs, ctx, true);
      if (P && isEquality(P) && keyOf(P.xs[0]) === keyOf(lhs)) return valueChain([lastSide(P), ...N.xs.slice(1)], ctx);
      return unclear("en ny definisjon; ingenting å sjekke den mot");
    }
    if (N.xs.length > 2) {
      // A chain after an equation is a new claim, not a step from it.
      if (P && isEquation(P)) return unclear("en kjede av likheter etter en likning sjekkes ikke");
      return valueChain(N.xs, ctx);
    }
    if (P && isEquation(P) && (P.t === "logic" || (P.t === "rel" && P.xs.length === 2))) return sameEquation(P, N, ctx);
    return unclear("likningen følger ikke en likning");
  }
  if (N.t === "logic") return P && isEquation(P) ? sameEquation(P, N, ctx) : unclear("ingenting å sjekke mot");
  if (!P) return unclear("ingenting å sjekke mot");
  if (isEquation(P) || (P.t === "rel" && !isEquality(P))) return unclear("et uttrykk etter en likning sjekkes ikke");
  return valueChain([lastSide(P), N], ctx);
}

/** Whether a student's answer has the fasit's value (a gap), proved by the CAS. */
export async function checkAnswer(answer: string, fasit: string, cas: Cas, options: StepOptions = {}): Promise<StepCheck> {
  const a = parseExpr(answer, { names: options.names });
  if (!a.ok) return unclear(a.message);
  const f = parseExpr(fasit, { names: options.names });
  if (!f.ok) return unclear(f.message);
  return sameValue(a.node, f.node, context(cas, options));
}

/**
 * Whether an answer that isn't the fasit is a part of it: one of its terms, or a product of some of a term's factors
 * (6x or e^{3x²} in 6x·e^{3x²}), with a variable in it. One CAS call. The tutor is told so it can say what is missing;
 * it is never a verdict.
 */
export async function partOfAnswer(answer: string, fasit: string, cas: Cas, options: StepOptions = {}): Promise<boolean> {
  const a = parseExpr(answer, { names: options.names });
  const f = parseExpr(fasit, { names: options.names });
  if (!a.ok || !f.ok || !freeNames(a.node).size) return false;
  const ctx = context(cas, options);
  const flat = (n: CasNode): CasNode[] => (n.t === "mul" ? n.factors.flatMap(flat) : [n]);
  const parts = new Map<string, CasNode>();
  const terms = f.node.t === "add" ? f.node.terms.map((t) => t.x) : [f.node.t === "neg" ? f.node.x : f.node];
  for (const term of terms) {
    if (terms.length > 1) parts.set(toGiac(term), term);
    const factors = flat(term);
    // Up to five factors: at most 30 products, in one call.
    if (factors.length < 2 || factors.length > 5) continue;
    for (let mask = 1; mask < (1 << factors.length) - 1; mask++) {
      const chosen = factors.filter((_, i) => mask & (1 << i));
      const node: CasNode = chosen.length === 1 ? chosen[0] : { t: "mul", factors: chosen };
      parts.set(toGiac(node), node);
    }
  }
  const typed = toCas(a.node, ctx.env);
  if (!typed.ok) return false;
  const items: CasText[] = [];
  for (const part of parts.values()) {
    if (!freeNames(part).size) continue;
    const text = toCas(part, ctx.env);
    if (text.ok) items.push(giac`normal((${text.text})-(${typed.text}))`);
  }
  const out = await callList(ctx, items);
  return Boolean(out?.some((o) => o.trim() === "0"));
}

/**
 * Whether a graph's hole is one: the curve as written is undefined at x (read from the curve, since Giac would
 * simplify x/x to 1 first) and has a finite limit there. The height is the limit, as Giac text: the board draws it
 * and never writes it.
 */
export async function checkHole(
  curve: CasNode,
  x: string | number,
  cas: Cas,
  env: CasEnv = {},
): Promise<{ ok: true; y: string; value: number | null } | { ok: false; message: string }> {
  const ctx: Context = { cas, env: {} };
  const shown = typeof x === "number" ? String(x).replace(".", ",") : x;
  // The graph's parameters at their values and its functions written out, so the hole is read from the curve as
  // the student sees it.
  const expanded = expandNames(curve, env);
  if (!expanded.ok) return { ok: false, message: expanded.message };
  let at: CasNode;
  if (typeof x === "number") {
    if (!Number.isFinite(x)) return { ok: false, message: "x er ikke et tall" };
    at = numberNode(x);
  } else {
    const parsed = parseExpr(x, { names: new Set([...(env.params?.keys() ?? []), ...(env.defs?.keys() ?? [])]) });
    if (!parsed.ok) return { ok: false, message: parsed.message };
    const point = expandNames(parsed.node, env);
    if (!point.ok) return { ok: false, message: point.message };
    at = point.node;
  }
  const f = toCas(expanded.node);
  const X = toCas(at);
  if (!f.ok) return { ok: false, message: f.message };
  if (!X.ok) return { ok: false, message: X.message };
  // The hole's x must be a defined, finite real number (1/(h−h) is not one, though Giac has a limit «there»).
  const atDomain = restrictions(at);
  const atDefined = atDomain ? await constantsHold(atDomain, ctx) : null;
  const xValue = atDefined ? await call(ctx, giac`evalf(${X.text},15)`) : null;
  if (atDefined !== true || xValue === null || toFloat(xValue) === null) return { ok: false, message: `x = ${shown} er ikke et reelt tall` };
  const rs = restrictions(expanded.node);
  if (!rs) return { ok: false, message: "koden kan ikke avgjøre hvor kurven er definert" };
  const defined = await definedAt(rs, VARIABLE, X.text, ctx);
  if (defined === null) return { ok: false, message: `koden kan ikke avgjøre om kurven er definert i x = ${shown}` };
  if (defined) return { ok: false, message: `kurven er definert i x = ${shown}, så der er det ikke noe hull` };
  const X_ = VARIABLE as CasText;
  const [limit, value] = (await callList(ctx, [giac`limit(${f.text},${X_},${X.text})`, giac`evalf(limit(${f.text},${X_},${X.text}),15)`])) ?? [];
  if (limit === undefined) return { ok: false, message: "Giac kunne ikke regne ut grenseverdien" };
  const height = value === undefined ? null : toFloat(value);
  if (/undef|infinity/.test(limit) || height === null) return { ok: false, message: `kurven har ingen endelig, reell grenseverdi i x = ${shown} (bruk asymptote)` };
  return { ok: true, y: limit, value: height };
}

// --- what is missing -----------------------------------------------------------------------------------------------

export type MissingPart =
  | { ok: true; kind: "faktor" | "ledd"; /** What is missing, as Giac text: never shown (it is the answer). */ value: string }
  | { ok: false; message: string };

/** Whether a tree reads as a factor: nothing with x divides it (2x, x + 1, −2, not 2/x or x⁻¹). */
function factorLike(n: CasNode): boolean {
  for (const m of walk(n)) {
    if (m.t === "div" && hasVariable(m.d)) return false;
    if (m.t === "pow" && hasVariable(m.b) && (m.e.t === "neg" || (m.e.t === "num" && Number(m.e.text) < 0))) return false;
  }
  return true;
}

/** A sum's terms with their signs, as trees. */
const termsOf = (n: CasNode): CasNode[] => (n.t === "add" ? n.terms.map((t) => (t.minus ? ({ t: "neg", x: t.x } as CasNode) : t.x)) : []);

/**
 * What a line that should follow from the one before is missing, compared with what it should be: the value of its
 * left side (f′(x) with f from the line before, (E)′), or the line before's last side (a continuation, a simplification).
 * A term is missing when the difference is one of the right answer's terms (as the CAS writes it, or expanded); a
 * factor when the right answer over the student's is a factor (no x in a denominator), or a whole number other than ±1.
 * Anything else is refused with a reason: the model never chooses what is missing.
 */
export async function missingPart(prev: string | null, next: string, cas: Cas, options: StepOptions = {}): Promise<MissingPart> {
  const fail = (message: string): MissingPart => ({ ok: false, message });
  const ctx = context(cas, options);
  const parsedNext = parseLine(next, { names: options.names });
  if (!parsedNext.ok) return fail(parsedNext.message);
  const parsedPrev = prev === null ? null : parseLine(prev, { names: options.names });
  const P = parsedPrev?.ok ? parsedPrev.line.node : null;
  const N = parsedNext.line.node;
  const equation = "en likning: koden finner bare det som mangler i et uttrykk eller en derivert (f'(x) = …)";
  if ([...walk(N)].some((m) => m.t === "sym" && m.name === GAP_NAME)) return fail("linja har en luke");
  let right: CasNode;
  if (parsedNext.line.lead) {
    if (!P) return fail("linja fortsetter ingen linje");
    if (parsedNext.line.lead !== "=" || isEquation(P)) return fail(equation);
    right = lastSide(P);
  } else if (N.t === "rel") {
    if (!isEquality(N)) return fail("en ulikhet: koden finner ikke hva som mangler i den");
    const lhs = N.xs[0];
    // The step checker's reference: f′(x) from the defined f, never a line before it that may be wrong itself; the line
    // before with the same left side only where nothing defines it.
    if (isApplication(lhs) && toCas(lhs, ctx.env).ok) right = lhs;
    else if (isApplication(lhs) && P && isEquality(P) && keyOf(P.xs[0]) === keyOf(lhs)) right = lastSide(P);
    else if (isApplication(lhs)) right = lhs;
    else if (N.xs.length > 2) right = N.xs[N.xs.length - 2];
    else return fail(equation);
  } else {
    if (N.t === "logic" || !P || isEquation(P) || (P.t === "rel" && !isEquality(P))) return fail(P ? equation : "ingen linje før å sammenligne med");
    right = lastSide(P);
  }
  const student = lastSide(N);
  const [pr, ps] = [await prepare(right, ctx), await prepare(student, ctx)];
  if (!pr.ok || !ps.ok) return fail(`koden kan ikke regne ut hva linja skulle vært${!pr.ok ? ` (${pr.message})` : ""}`);
  const R = toCas(pr.p.node);
  const S = toCas(ps.p.node);
  if (!R.ok || !S.ok) return fail("koden kan ikke regne ut hva linja skulle vært");
  const [diff, ratio, expanded] = (await callList(ctx, [giac`simplify(${R.text}-(${S.text}))`, giac`simplify((${R.text})/(${S.text}))`, giac`expand(${R.text})`])) ?? [];
  if (diff === undefined) return fail("Giac kunne ikke sammenligne linjene");
  if (diff === "0") return fail("linja holder (CAS), så ingenting mangler");
  const D = fromGiac(diff);
  const D_ = D && toCas(D);
  /**
   * The line with the box filled in must be right wherever the right answer is: the student's side and what is missing
   * may not be undefined where the right answer is defined (3x/(x − 1) times x² − x is not 3x² at x = 1).
   */
  const fillsRight = async (part: CasNode, kind: "faktor" | "ledd"): Promise<string | null> => {
    // The filled-in line against the reference, by the CAS.
    const P_ = toCas(part);
    if (!P_.ok) return "koden kan ikke regne med det som mangler, så den tegner ingen boks";
    const filled = kind === "faktor" ? giac`(${S.text})*(${P_.text})` : giac`(${S.text})+(${P_.text})`;
    const [rest] = (await callList(ctx, [giac`simplify(${R.text}-(${filled}))`])) ?? [];
    if (rest !== "0") return "koden kan ikke vise at linja med boksen fylt ut er riktig, så den tegner ingen boks";
    const [rr, rs, rq] = [domainOf(pr.p), domainOf(ps.p), restrictions(part)];
    if (!rr || !rs || !rq) return "koden vet ikke hvor linja er definert, så den tegner ingen boks";
    const vars = [...new Set([...freeNames(pr.p.node), ...freeNames(ps.p.node), ...freeNames(part)])];
    const differ = await domainDifference([...rs, ...rq], rr, vars, ctx);
    if (differ === null) return "koden kan ikke vise at linja med boksen fylt ut er riktig overalt, så den tegner ingen boks";
    if (differ.length) return `med boksen fylt ut ville linja ikke vært definert for x = ${differ.join(", ")}, der svaret er det; pek på feilen med ring, lapp eller pil i stedet`;
    return null;
  };
  // A term: the difference is one of the right answer's terms.
  const expandedNode = expanded === undefined ? null : fromGiac(expanded);
  const candidates = [...termsOf(pr.p.node), ...(expandedNode && termsOf(expandedNode).length <= 6 ? termsOf(expandedNode) : [])];
  const texts = candidates.map((t) => toCas(t)).filter((t): t is { ok: true; text: CasText } => t.ok);
  if (D_?.ok && texts.length) {
    const same = await callList(ctx, texts.map((t) => giac`simplify(${t.text}-(${D_.text}))`));
    if (same?.includes("0")) {
      const wrong = await fillsRight(D!, "ledd");
      return wrong ? fail(wrong) : { ok: true, kind: "ledd", value: diff };
    }
  }
  // A factor: the right answer over the student's.
  const q = ratio === undefined ? null : fromGiac(ratio);
  if (q && ratio !== "1" && ratio !== "-1" && factorLike(q)) {
    const whole = /^-?\d+$/.test(ratio!);
    if (hasVariable(q) || whole) {
      const wrong = await fillsRight(q, "faktor");
      return wrong ? fail(wrong) : { ok: true, kind: "faktor", value: ratio! };
    }
  }
  return fail("koden finner ikke at akkurat én faktor eller ett ledd mangler; pek på feilen med ring, lapp eller pil i stedet");
}

/**
 * Whether a tree as written is defined at x = at (a constant tree): its restrictions are substituted one by one, so a
 * zero denominator Giac would cancel first, (x − 2)/(x − 2) at 2, counts. Null when the domain isn't known.
 */
export async function definedAtPoint(n: CasNode, at: CasNode, cas: Cas): Promise<boolean | null> {
  const rs = restrictions(n);
  const z = toCas(at);
  if (!rs || !z.ok) return null;
  return definedAt(rs, VARIABLE, z.text, context(cas, {}));
}

/**
 * The limits of a tree in x from the right and from the left at x = at (each as Giac gives it), so a value from
 * substituting is claimed as the limit only when both agree with it. Null when Giac can't give both.
 */
export async function oneSidedLimits(n: CasNode, at: CasNode, cas: Cas): Promise<[string, string] | null> {
  const t = toCas(n);
  const z = toCas(at);
  if (!t.ok || !z.ok) return null;
  const x = VARIABLE as CasText;
  const out = await callList(context(cas, {}), [giac`limit(${t.text},${x},${z.text},1)`, giac`limit(${t.text},${x},${z.text},-1)`]);
  return out ? [out[0], out[1]] : null;
}

/** How near x comes to the point when a limit is checked numerically: ever nearer, on each side the limit needs. */
const NEAR = ["1/100", "1/10000", "1/1000000"] as CasText[];

/**
 * Whether a tree in x is a real number at points ever nearer to x = at, on the sides a limit needs (1: from the right,
 * −1: from the left, 0: both). Giac gives a limit «there» for sqrt(−x²) at 0, where nothing near 0 is real, so a limit
 * is claimed only where this holds. Not checked at infinity (true). Null when the CAS can't tell.
 */
export async function realAround(n: CasNode, at: CasNode, cas: Cas, direction: 0 | 1 | -1 = 0): Promise<boolean | null> {
  if (/inf/.test(toGiac(at))) return true;
  const t = toCas(n);
  const z = toCas(at);
  if (!t.ok || !z.ok) return null;
  const x = VARIABLE as CasText;
  const signs = direction === 0 ? ["+", "-"] : [direction === 1 ? "+" : "-"];
  const items = signs.flatMap((sign) => NEAR.map((h) => giac`evalf(subst(${t.text},${x}=(${z.text})${sign as CasText}${h}))`));
  const out = await callList(context(cas, {}), items);
  return out ? out.every((v) => toFloat(v) !== null) : null;
}

/** Whether two trees are equal by the CAS, simplify(a − b) = 0 (false when Giac can't tell). */
export async function simplifiesEqual(a: CasNode, b: CasNode, cas: Cas): Promise<boolean> {
  const [ta, tb] = [toCas(a), toCas(b)];
  if (!ta.ok || !tb.ok) return false;
  const [d] = (await callList(context(cas, {}), [giac`simplify(${ta.text}-(${tb.text}))`])) ?? [];
  return d === "0";
}

/** The value of a limit as the CAS finds it (Giac text), when it is a finite real number. */
export async function limitValue(n: CasNode, cas: Cas, options: StepOptions = {}): Promise<{ ok: true; value: string } | { ok: false; message: string }> {
  if (!isLimit(n)) return { ok: false, message: "ikke en grenseverdi" };
  const ctx = context(cas, options);
  const p = await prepare(n, ctx);
  if (!p.ok) return { ok: false, message: p.message };
  const text = toCas(p.p.node);
  if (!text.ok) return { ok: false, message: text.message };
  const limit = p.p.node;
  if (limit.t === "call") {
    const [expr, , point, side] = limit.args;
    const direction = side === undefined ? 0 : side.t === "num" ? (Number(side.text) > 0 ? 1 : -1) : side.t === "neg" ? -1 : null;
    const real = direction === null ? null : await realAround(expr, point, cas, direction);
    if (real !== true) return { ok: false, message: "uttrykket er ikke et reelt tall nær punktet på begge sider, så grenseverdien er ikke avgjort" };
  }
  // Through a list: a lone fraction comes back as «5/2=2.5», which is no value to store.
  const [out] = (await callList(ctx, [giac`simplify(${text.text})`])) ?? [];
  if (out === undefined) return { ok: false, message: "Giac kunne ikke regne ut grenseverdien" };
  const value = exactConstant(out);
  if (!value || !toCas(value).ok) return { ok: false, message: `grenseverdien er ikke et endelig tall (${out})` };
  return { ok: true, value: toGiac(value) };
}
