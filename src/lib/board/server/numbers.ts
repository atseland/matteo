/**
 * Numbers the board computes with the CAS: values of expressions, a curve at a point, and sign analysis for sign
 * charts and number lines. The model writes expressions and input values (an x, a window); every number the student
 * sees comes from here. Everything that goes to Giac passes the core's boundary (toCas, or the giac template with
 * checked parts).
 */
import { casToLatex } from "@/lib/math/cas-latex";
import { giac, parseList, toFloat, type Cas, type CasText } from "../cas";
import { evaluate, expandNames, freeNames, parseExpr, toCas, toGiac, VARIABLE, walk, type CasNode, type Definitions } from "../expr";

/** What expressions on a graph may refer to: its parameters (by current value) and its functions (f(x) = …). */
export type Scope = {
  params: ReadonlyMap<string, number>;
  defs: Definitions;
};

export const scopeNames = (scope: Scope) => new Set([...scope.params.keys(), ...scope.defs.keys()]);

const X = toCasOrThrow({ t: "sym", name: VARIABLE, primes: 0 } as CasNode);

function toCasOrThrow(n: CasNode): CasText {
  const r = toCas(n);
  if (!r.ok) throw new Error(r.message);
  return r.text;
}

/** A float as an exact Giac number (0.25 is 25/100), so the CAS doesn't round. */
export function numberCas(v: number): CasText {
  if (!Number.isFinite(v)) throw new Error("not a finite number");
  const s = Number.isInteger(v) ? String(Math.abs(v)) : Math.abs(v).toFixed(12).replace(/0+$/, "");
  const parsed = parseExpr(s);
  if (!parsed.ok) throw new Error(parsed.message);
  const text = toCasOrThrow(parsed.node);
  return v < 0 ? giac`(-${text})` : text;
}

/** A tree as checked Giac text, with the scope's functions written out and its parameters at their values. */
export function scopedCas(node: CasNode, scope: Scope): CasText | { error: string } {
  const r = toCas(node, { defs: scope.defs });
  if (!r.ok) return { error: r.message };
  let text = r.text;
  for (const [name, value] of scope.params) {
    const sym = toCas({ t: "sym", name, primes: 0 } as CasNode);
    if (!sym.ok) return { error: sym.message };
    text = giac`subst(${text},${sym.text}=${numberCas(value)})`;
  }
  return text;
}

export type Parsed = { ok: true; node: CasNode } | { ok: false; message: string };

/** Parses an expression that may use the scope's names (and `extra`, such as x), refusing other free names. */
export function parseScoped(text: string, scope: Scope, extra: ReadonlySet<string> = new Set()): Parsed {
  const names = new Set([...scopeNames(scope), ...extra]);
  const parsed = parseExpr(text, { names });
  if (!parsed.ok) return parsed;
  const unknown = [...freeNames(parsed.node)].filter((n) => !names.has(n));
  if (unknown.length) return { ok: false, message: `«${text}» har ukjente navn: ${unknown.join(", ")}` };
  const checked = toCas(parsed.node, { defs: scope.defs });
  if (!checked.ok) return { ok: false, message: `«${text}»: ${checked.message}` };
  return parsed;
}

/** The value of a number or an expression without x, as a float; a Norwegian message when it has none. */
export async function numberValue(value: number | string, scope: Scope, cas: Cas): Promise<number | { error: string }> {
  if (typeof value === "number") return value;
  const parsed = parseScoped(value, scope);
  if (!parsed.ok) return { error: parsed.message };
  if (freeNames(parsed.node).has(VARIABLE)) return { error: `«${value}» skal være et tall, ikke et uttrykk i x` };
  // Plain numbers and closed expressions need no CAS call.
  if (!scope.defs.size) {
    const direct = evaluate(parsed.node, Object.fromEntries(scope.params));
    if (Number.isFinite(direct)) return direct;
  }
  const text = scopedCas(parsed.node, scope);
  if (typeof text !== "string") return text;
  const res = await cas(giac`evalf(${text})`);
  const v = res.ok ? toFloat(res.output) : null;
  return v === null ? { error: `«${value}» har ingen reell verdi` } : v;
}

/** f(x) at a point, as a float; null where f is undefined there. */
export async function valueAt(node: CasNode, x: number, scope: Scope, cas: Cas): Promise<number | null> {
  const f = scopedCas(node, scope);
  if (typeof f !== "string") return null;
  const res = await cas(giac`evalf(subst(${f},${X}=${numberCas(x)}))`);
  return res.ok ? toFloat(res.output) : null;
}

/** f′(x) at a point, as a float. */
export async function slopeAt(node: CasNode, x: number, scope: Scope, cas: Cas): Promise<number | null> {
  const f = scopedCas(node, scope);
  if (typeof f !== "string") return null;
  const res = await cas(giac`evalf(subst(diff(${f},${X}),${X}=${numberCas(x)}))`);
  return res.ok ? toFloat(res.output) : null;
}

/** The value of `node` with x put in, as a float (a table cell); null where it is undefined. */
export async function cellValue(node: CasNode, variable: string, x: number, scope: Scope, cas: Cas): Promise<number | null> {
  const f = scopedCas(node, scope);
  if (typeof f !== "string") return null;
  const v = toCas({ t: "sym", name: variable, primes: 0 } as CasNode);
  if (!v.ok) return null;
  const res = await cas(giac`evalf(subst(${f},${v.text}=${numberCas(x)}))`);
  return res.ok ? toFloat(res.output) : null;
}

/** An exact CAS value as LaTeX, or its decimal value (with `decimals`) when asked or when it has no short form. */
export async function valueLatex(node: CasNode, scope: Scope, cas: Cas, decimals?: number): Promise<string | { error: string }> {
  const text = scopedCas(node, scope);
  if (typeof text !== "string") return text;
  if (decimals === undefined) {
    const res = await cas(giac`simplify(${text})`);
    const latex = res.ok && !/undef|infinity|\bi\b/.test(res.output) ? casToLatex(res.output) : null;
    if (latex && latex.length <= 60) return latex;
  }
  const res = await cas(giac`evalf(${text})`);
  const v = res.ok ? toFloat(res.output) : null;
  if (v === null) return { error: "verdien er ikke et reelt tall" };
  return decimalLatex(decimals === undefined ? Number(v.toPrecision(6)) : Number(v.toFixed(decimals)), decimals);
}

/** A decimal the Norwegian way: 3{,}9; with `decimals`, exactly that many. */
export function decimalLatex(v: number, decimals?: number): string {
  if (!Number.isFinite(v)) return "\\text{udefinert}";
  const s = decimals === undefined ? String(Number(v.toPrecision(6))) : v.toFixed(decimals);
  if (/e/i.test(s)) return casToLatex(s.replace(/e\+?/i, "*10^")) ?? s;
  return s.replace(".", "{,}");
}

/** A number in a Norwegian message: 2,5. */
export const plain = (v: number) => String(Number(v.toPrecision(6))).replace(".", ",");

// --- sign analysis ------------------------------------------------------------------------------------------------

export type Factor = { node: CasNode; denominator: boolean; zeros: number[] };
/** A zero or a point where the expression as written is undefined (`excluded`: a pole, or a factor cancelled away). */
export type SignPoint = { x: number; latex: string; excluded?: boolean };
export type SignAnalysis = {
  /** The expression as the CAS factored it. */
  factored: CasNode;
  constant: number;
  factors: Factor[];
  points: SignPoint[];
  /** A point inside each interval between the points (one more than the points). */
  tests: number[];
};

const MAX_POINTS = 8;
const MAX_FACTORS = 6;

/** Splits a factored tree into a constant and factors (numerator and denominator). */
function split(n: CasNode, denominator: boolean, out: { constant: number; factors: { node: CasNode; denominator: boolean }[] }) {
  if (!freeNames(n).has(VARIABLE)) {
    const v = evaluate(n, {});
    out.constant *= denominator ? 1 / v : v;
    return;
  }
  switch (n.t) {
    case "mul":
      for (const f of n.factors) split(f, denominator, out);
      return;
    case "div":
      split(n.n, denominator, out);
      split(n.d, !denominator, out);
      return;
    case "neg":
      out.constant *= -1;
      split(n.x, denominator, out);
      return;
    default:
      out.factors.push({ node: n, denominator });
  }
}

/** The real zeros of an expression in x (sorted), by the CAS. */
async function realZeros(node: CasNode, cas: Cas): Promise<SignPoint[] | null> {
  const f = toCas(node);
  if (!f.ok) return null;
  const res = await cas(giac`solve(${f.text}=0,${X})`);
  const items = res.ok ? parseList(res.output) : null;
  if (!items) return null;
  const zeros: SignPoint[] = [];
  for (const item of items) {
    const parsed = parseExpr(item);
    if (!parsed.ok) continue;
    const x = evaluate(parsed.node, {});
    if (Number.isFinite(x)) zeros.push({ x, latex: casToLatex(item) ?? toGiac(parsed.node) });
  }
  return zeros.sort((a, b) => a.x - b.x);
}

/**
 * The factors of an expression, their zeros, and one test point in each interval: what a sign chart and an
 * inequality's number line are drawn from. Signs are read with the closed evaluator at the test points.
 */
export async function analyseSigns(node: CasNode, scope: Scope, cas: Cas): Promise<SignAnalysis | { error: string }> {
  // The domain comes from the expression as written, its functions written out.
  const written = expandNames(node, { defs: scope.defs, params: scope.params });
  if (!written.ok) return { error: written.message };
  const domain = domainProblem(written.node);
  if (domain) return { error: domain };
  const text = scopedCas(node, scope);
  if (typeof text !== "string") return text;
  const res = await cas(giac`factor(${text})`);
  const parsed = res.ok ? parseExpr(res.output) : null;
  const factored = parsed?.ok ? parsed.node : null;
  if (!factored) return { error: "CAS kunne ikke faktorisere uttrykket" };
  const parts = { constant: 1, factors: [] as { node: CasNode; denominator: boolean }[] };
  split(factored, false, parts);
  if (parts.factors.length > MAX_FACTORS) return { error: `uttrykket har mer enn ${MAX_FACTORS} faktorer` };
  const factors: Factor[] = [];
  const points: SignPoint[] = [];
  const zeros = await Promise.all(parts.factors.map((f) => realZeros(f.node, cas)));
  for (const [i, f] of parts.factors.entries()) {
    const z = zeros[i];
    if (!z) return { error: `CAS fant ikke nullpunktene til ${toGiac(f.node)}` };
    factors.push({ ...f, zeros: z.map((p) => p.x) });
    for (const p of z) if (!points.some((q) => Math.abs(q.x - p.x) < 1e-9)) points.push(p);
  }
  // The CAS cancels (x²−4)/(x−2) to x+2; the expression as written is still undefined at 2. Every denominator of
  // the original (its functions written out) keeps its zeros as excluded points.
  const denominators: CasNode[] = [];
  for (const m of walk(written.node)) {
    if (m.t === "div" && freeNames(m.d).has(VARIABLE)) denominators.push(m.d);
    if (m.t === "pow" && freeNames(m.b).has(VARIABLE) && evaluate(m.e, {}) < 0) denominators.push(m.b);
  }
  const poles = await Promise.all(denominators.map((d) => realZeros(d, cas)));
  if (poles.some((p) => p === null)) return { error: "CAS fant ikke hvor uttrykket er udefinert" };
  for (const p of poles.flat()) {
    const at = points.find((q) => Math.abs(q.x - p!.x) < 1e-9);
    if (at) at.excluded = true;
    else points.push({ ...p!, excluded: true });
  }
  points.sort((a, b) => a.x - b.x);
  if (points.length > MAX_POINTS) return { error: `mer enn ${MAX_POINTS} nullpunkter og bruddpunkter` };
  const xs = points.map((p) => p.x);
  const tests = xs.length ? [xs[0] - 1, ...xs.slice(1).map((x, i) => (xs[i] + x) / 2), xs[xs.length - 1] + 1] : [0.5];
  for (const t of tests) {
    if (!Number.isFinite(evaluate(factored, { [VARIABLE]: t }))) {
      return { error: "uttrykket er ikke definert overalt mellom nullpunktene (fortegnslinja trenger det)" };
    }
  }
  return { factored, constant: parts.constant, factors, points, tests };
}

/** The sign of an expression at x: zero is its own sign («x − x» is 0 everywhere, not positive). */
export function signAt(node: CasNode, x: number): "+" | "-" | "0" {
  const v = evaluate(node, { [VARIABLE]: x });
  return Math.abs(v) < 1e-12 ? "0" : v < 0 ? "-" : "+";
}

/** Functions defined on all of ℝ: an expression of these, rational functions and e^… has its domain from its denominators. */
const EVERYWHERE: ReadonlySet<string> = new Set(["exp", "sin", "cos", "abs"]);

/**
 * Why code can't establish where the expression is defined, or null. Only rational functions, integer powers, e^…
 * and functions defined everywhere qualify: the CAS's factoring drops a root's or a logarithm's domain
 * (sqrt(x)^2 becomes x), so those are refused rather than drawn wrong.
 */
function domainProblem(n: CasNode): string | null {
  for (const m of walk(n)) {
    if (m.t === "call" && !EVERYWHERE.has(m.name)) return `koden kan ikke avgjøre definisjonsmengden til ${m.name}(…) her`;
    if (m.t === "pow" && !(m.b.t === "sym" && m.b.name === "e")) {
      const e = freeNames(m.e).size ? NaN : evaluate(m.e, {});
      if (!Number.isInteger(e)) return "koden kan ikke avgjøre definisjonsmengden til en potens som ikke har et heltall som eksponent";
    }
    if (m.t === "prime" || m.t === "fact" || m.t === "rel" || m.t === "logic" || m.t === "list" || m.t === "range") {
      return "koden kan ikke avgjøre definisjonsmengden til uttrykket";
    }
  }
  return null;
}
