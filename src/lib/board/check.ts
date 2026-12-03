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
 * Giac simplifies before it substitutes (x²/x is x), so where a line is defined is read from the line as written
 * (`restrictions`): a denominator is nonzero, a logarithm's argument positive, a square root's nonnegative. Two lines
 * with the same value are `ok` on the same domain; where only the zeros of denominators differ, with a note
 * ((x²−4)/(x−2) = x + 2 for x ≠ 2); otherwise `uavklart`.
 */
import { casList, giac, parseList, toFloat, type Cas, type CasText } from "./cas";
import { GAP_NAME, VARIABLE, freeNames, keyOf, parseExpr, parseLine, toCas, walk, type CasEnv, type CasNode, type Definitions } from "./expr";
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
  if (!n || output.includes(".") || freeNames(n).size) return null;
  for (const node of walk(n)) if (node.t === "sym" && node.name === "i") return null;
  return n;
}

// --- where a line is defined ---------------------------------------------------------------------------------------

type Restriction = { kind: "≠0" | ">0" | "≥0"; node: CasNode; key: string };

const hasVariable = (n: CasNode) => freeNames(n).size > 0;

/** An exponent as a reduced fraction of whole numbers (2, 0.5, -1/3), or null. */
function rationalExponent(n: CasNode): { p: number; q: number } | null {
  if (n.t === "neg") {
    const r = rationalExponent(n.x);
    return r && { p: -r.p, q: r.q };
  }
  const whole = (m: CasNode) => (m.t === "num" && /^\d+(\.\d+)?$/.test(m.text) ? m.text : null);
  let p: number;
  let q: number;
  if (n.t === "num" && whole(n)) {
    const [a, b = ""] = n.text.split(".");
    p = Number(a + b);
    q = 10 ** b.length;
  } else if (n.t === "div" && n.n.t === "num" && n.d.t === "num" && /^\d+$/.test(n.n.text) && /^\d+$/.test(n.d.text)) {
    p = Number(n.n.text);
    q = Number(n.d.text);
  } else return null;
  if (!q) return null;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(p, q) || 1;
  return { p: p / g, q: q / g };
}

function substitute(n: CasNode, name: string, by: CasNode): CasNode {
  if (n.t === "sym" && n.name === name && !n.primes) return by;
  switch (n.t) {
    case "rel":
    case "logic":
      return { ...n, xs: n.xs.map((x) => substitute(x, name, by)) };
    case "add":
      return { ...n, terms: n.terms.map((t) => ({ minus: t.minus, x: substitute(t.x, name, by) })) };
    case "mul":
      return { ...n, factors: n.factors.map((x) => substitute(x, name, by)) };
    case "div":
      return { ...n, n: substitute(n.n, name, by), d: substitute(n.d, name, by) };
    case "pow":
      return { ...n, b: substitute(n.b, name, by), e: substitute(n.e, name, by) };
    case "call":
      return { ...n, args: n.args.map((x) => substitute(x, name, by)) };
    case "neg":
    case "fact":
    case "prime":
      return { ...n, x: substitute(n.x, name, by) };
    case "list":
      return { ...n, items: n.items.map((x) => substitute(x, name, by)) };
    default:
      return n;
  }
}

const DEFINED_EVERYWHERE = new Set(["sin", "cos", "exp", "atan", "arctan", "sinh", "cosh", "tanh", "abs", "floor", "ceil", "norm", "dot"]);
const POSITIVE_ARGUMENT = new Set(["ln", "log", "lg", "log10"]);

/**
 * Where a tree is defined, read from the tree as written: the conditions on its subexpressions. Null when the tree
 * holds something whose domain this doesn't know (tan, arcsin, a limit with a variable in it).
 */
function restrictions(n: CasNode, env: CasEnv): Restriction[] | null {
  const out = new Map<string, Restriction>();
  const add = (kind: Restriction["kind"], node: CasNode) => {
    if (hasVariable(node)) out.set(`${kind}${keyOf(node)}`, { kind, node, key: `${kind}${keyOf(node)}` });
  };
  const visit = (m: CasNode, depth: number): boolean => {
    if (depth > 8) return false;
    const all = (...xs: CasNode[]) => xs.every((x) => visit(x, depth));
    switch (m.t) {
      case "num":
        return true;
      case "sym": {
        const role = env.roles?.get(m.name + "'".repeat(m.primes));
        return role ? visit(role, depth + 1) : true;
      }
      case "div":
        add("≠0", m.d);
        return all(m.n, m.d);
      case "pow": {
        if (m.b.t === "sym" && m.b.name === "e") return all(m.e);
        const r = rationalExponent(m.e);
        if (r) {
          if (r.p < 0) add("≠0", m.b);
          if (r.q % 2 === 0) add("≥0", m.b);
          return all(m.b);
        }
        if (!hasVariable(m.e)) {
          add("≥0", m.b);
          return all(m.b, m.e);
        }
        // A variable exponent: the base must be positive.
        if (hasVariable(m.b)) add(">0", m.b);
        else if (!(m.b.t === "num" || (m.b.t === "sym" && m.b.name === "pi"))) return false;
        return all(m.b, m.e);
      }
      case "call": {
        const body = env.defs?.get(m.name);
        if (body && m.args.length === 1) return all(...m.args) && visit(substitute(body, VARIABLE, m.args[0]), depth + 1);
        if (POSITIVE_ARGUMENT.has(m.name) && m.args.length === 1) add(">0", m.args[0]);
        else if (m.name === "sqrt" && m.args.length === 1) add("≥0", m.args[0]);
        else if (m.name === "nthroot" && m.args.length === 2) {
          const k = m.args[1];
          if (!(k.t === "num" && /^\d+$/.test(k.text) && Number(k.text) % 2 === 1)) add("≥0", m.args[0]);
        } else if (!DEFINED_EVERYWHERE.has(m.name) && hasVariable(m)) return false;
        return all(...m.args);
      }
      case "fact":
        return !hasVariable(m.x) && all(m.x);
      case "prime":
        return all(m.x);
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
  return visit(n, 0) ? [...out.values()] : null;
}

/**
 * Whether a tree with these restrictions is defined at v = z (exact Giac text): true, false, or null when Giac can't
 * tell. Every restriction is substituted on its own, so Giac's simplification can't hide a zero denominator.
 */
async function definedAt(rs: Restriction[], v: string, z: CasText, ctx: Context): Promise<boolean | null> {
  if (!rs.length) return true;
  const exprs = rs.map((r) => toCas(r.node, ctx.env));
  if (exprs.some((e) => !e.ok)) return null;
  const texts = exprs.map((e) => (e as { text: CasText }).text);
  const V = toCas({ t: "sym", name: v, primes: 0 });
  if (!V.ok) return null;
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

/**
 * Where two lines with the same value differ in being defined: the zeros of denominators only one of them has. The
 * values where exactly one is defined are returned (the note «for x ≠ 2»); null when it can't be established.
 */
async function domainDifference(ra: Restriction[], rb: Restriction[], vars: string[], ctx: Context): Promise<string[] | null> {
  const keysA = new Set(ra.map((r) => r.key));
  const keysB = new Set(rb.map((r) => r.key));
  const differing = [...ra.filter((r) => !keysB.has(r.key)), ...rb.filter((r) => !keysA.has(r.key))];
  if (!differing.length) return [];
  if (vars.length !== 1 || differing.some((r) => r.kind !== "≠0")) return null;
  const v = vars[0];
  const V = toCas({ t: "sym", name: v, primes: 0 });
  const exprs = differing.map((r) => toCas(r.node, ctx.env));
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

// --- equal value ---------------------------------------------------------------------------------------------------

/**
 * A counterexample at sample points, where both trees are defined: a feil, or null when the values agree (which
 * proves nothing).
 */
async function counterexample(a: CasText, b: CasText, conditions: Restriction[], vars: string[], ctx: Context): Promise<StepCheck | null> {
  const points = vars.length ? SAMPLES.map((_, k) => vars.map((__, j) => SAMPLES[(k + j * 2) % SAMPLES.length])) : [[]];
  const conds = conditions.map((r) => toCas(r.node, ctx.env)).filter((c): c is { ok: true; text: CasText } => c.ok).map((c) => c.text);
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

/** Whether two expressions have the same value, proved by the CAS on the domain both are defined on. */
async function sameValue(a: CasNode, b: CasNode, ctx: Context): Promise<StepCheck> {
  const A = toCas(a, ctx.env);
  if (!A.ok) return unclear(A.message);
  const B = toCas(b, ctx.env);
  if (!B.ok) return unclear(B.message);
  const ra = restrictions(a, ctx.env);
  const rb = restrictions(b, ctx.env);
  const vars = [...new Set([...freeNames(a), ...freeNames(b), ...(ctx.env.defs?.size ? [VARIABLE] : [])])].filter((v) => !ctx.env.roles?.has(v));
  const [simplified, normalised] = (await callList(ctx, [giac`simplify(${A.text}-(${B.text}))`, giac`normal(${A.text}-(${B.text}))`])) ?? [];
  if (simplified === "0" || normalised === "0") {
    if (!ra || !rb) return unclear("Giac forenkler differansen til 0, men det er uklart hvor linjene er definert");
    const excluded = await domainDifference(ra, rb, vars, ctx);
    if (excluded === null) return unclear("Giac forenkler differansen til 0, men linjene kan være definert for ulike verdier");
    return excluded.length
      ? okay(`Giac forenkler differansen til 0, for ${vars[0]} ≠ ${excluded.join(", ")}`, { variable: vars[0], excluded })
      : okay("Giac forenkler differansen til 0");
  }
  // An exact nonzero constant difference is a counterexample everywhere both are defined.
  const constant = simplified !== undefined ? exactConstant(simplified) : null;
  if (constant && ra && rb && !ra.length && !rb.length) return wrong(`differansen er ${simplified}, ikke 0`);
  const found = await counterexample(A.text, B.text, [...(ra ?? []), ...(rb ?? [])], vars, ctx);
  return found ?? unclear("like i prøvepunktene, men Giac kan ikke vise at de er like");
}

/** Each pair of neighbouring sides has the same value; checked one pair at a time, stopping at a counterexample. */
async function valueChain(sides: CasNode[], ctx: Context): Promise<StepCheck> {
  const checks: StepCheck[] = [];
  for (let i = 1; i < sides.length; i++) {
    const check = await sameValue(sides[i - 1], sides[i], ctx);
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

/** Whether the next equation has the same solutions as the one before it. */
async function sameEquation(prev: CasNode, next: CasNode, ctx: Context): Promise<StepCheck> {
  const a = zeroForm(prev, ctx.env);
  const b = zeroForm(next, ctx.env);
  if (!a || !b) {
    const why = [prev, next].map((n) => (n.t === "rel" ? n.xs.map((x) => toCas(x, ctx.env)) : [])).flat().find((r) => !r.ok);
    return unclear(why && !why.ok ? why.message : "ulikheter og blandede utsagn sjekkes ikke ennå");
  }
  const ra = restrictions(prev, ctx.env);
  const rb = restrictions(next, ctx.env);
  const sameDomain = !!ra && !!rb && ra.length === rb.length && ra.every((r) => rb.some((s) => s.key === r.key));
  const [diff, ratio, ratioValue] = (await callList(ctx, [giac`simplify(${a}-${b})`, giac`simplify(${a}/${b})`, giac`evalf(simplify(${a}/${b}),15)`])) ?? [];
  if (sameDomain && diff === "0") return okay("samme likning");
  const r = ratioValue !== undefined ? toFloat(ratioValue) : null;
  if (sameDomain && ratio !== undefined && fromGiac(ratio) && !freeNames(fromGiac(ratio)!).size && r !== null && r !== 0) {
    return okay(`samme likning ganget med ${ratio}`);
  }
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

  if (parsedNext.line.lead) {
    if (!P) return unclear("linja fortsetter ingen linje");
    if (parsedNext.line.lead !== "=" || (N.t === "rel" && !isEquality(N))) return unclear("ulikheter sjekkes ikke ennå");
    return valueChain([lastSide(P), ...(N.t === "rel" ? N.xs : [N])], ctx);
  }
  if (N.t === "rel") {
    if (!isEquality(N)) return unclear("ulikheter sjekkes ikke ennå");
    const lhs = N.xs[0];
    if (isApplication(lhs)) {
      if (toCas(lhs, ctx.env).ok) return valueChain(N.xs, ctx);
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
 * Whether a graph's hole is one: the curve as written is undefined at x (read from the curve, since Giac would
 * simplify x/x to 1 first) and has a finite limit there. The height is the limit, as Giac text: the board draws it
 * and never writes it.
 */
export async function checkHole(curve: CasNode, x: string, cas: Cas): Promise<{ ok: true; y: string } | { ok: false; message: string }> {
  const at = parseExpr(x);
  if (!at.ok) return { ok: false, message: at.message };
  const ctx: Context = { cas, env: {} };
  const f = toCas(curve);
  const X = toCas(at.node);
  if (!f.ok) return { ok: false, message: f.message };
  if (!X.ok) return { ok: false, message: X.message };
  const rs = restrictions(curve, {});
  if (!rs) return { ok: false, message: "koden kan ikke avgjøre hvor kurven er definert" };
  const defined = await definedAt(rs, VARIABLE, X.text, ctx);
  if (defined === null) return { ok: false, message: `koden kan ikke avgjøre om kurven er definert i x = ${x}` };
  if (defined) return { ok: false, message: `kurven er definert i x = ${x}, så der er det ikke noe hull` };
  const limit = await call(ctx, giac`limit(${f.text},${VARIABLE as CasText},${X.text})`);
  if (limit === null) return { ok: false, message: "Giac kunne ikke regne ut grenseverdien" };
  if (/undef|infinity/.test(limit)) return { ok: false, message: `kurven har ingen endelig grenseverdi i x = ${x} (bruk asymptote)` };
  return { ok: true, y: limit };
}
