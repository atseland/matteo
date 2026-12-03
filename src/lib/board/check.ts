/**
 * Checking steps with the CAS (server only: it needs a Cas, which is Giac on the server). Every step the tutor writes,
 * and every line of the student's work, is checked against the line before it:
 *
 * - `ok`: Giac shows the step holds (equal value, the same equation, the derivative of the given function). The board
 *   shows ✓.
 * - `feil`: Giac finds a counterexample. The tutor's own step is not shown (correction round); the student's line is
 *   ringed in the focus colour.
 * - `uavklart`: Giac can't tell (inequalities, an unknown function, no real values to compare). Shown without ✓.
 *
 * Only a counterexample gives `feil`. Lines that are only expressions ((x²−4)/(x−2) → x+2) are checked as equal value,
 * with a note on the values where the first is undefined and the next is not (x ≠ 2).
 */
import { parseList, toFloat, type Cas } from "./cas";
import { casProblem, casText, freeNames, keyOf, parseExpr, parseLine, walk, VARIABLE, type CasNode, type Definitions } from "./expr";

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
const fmtSet = (xs: number[]) => (xs.length ? `{${[...xs].sort((a, b) => a - b).map(fmt).join("; ")}}` : "∅");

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
    if (arg.t !== "sym" || arg.name !== VARIABLE || defs.has(lhs.name) || casProblem(rhs, new Set(defs.keys()))) continue;
    defs.set(lhs.name, rhs);
  }
  return defs;
}

/** Whether a left side names a function's value: f(x), f'(x), (x²)′. Such a line states a value, not an equation. */
const isApplication = (n: CasNode) => (n.t === "call" && /^[a-zA-Z]$/.test(n.name)) || n.t === "prime";

const isEquality = (n: CasNode): n is Extract<CasNode, { t: "rel" }> => n.t === "rel" && n.ops.every((op) => op === "=" || op === "==");

/** The last side of a line: what a continuation («= …») goes on from. */
const lastSide = (n: CasNode) => (n.t === "rel" ? n.xs[n.xs.length - 1] : n);

type Context = { cas: Cas; defs: Definitions };

/** Values of a and b at sample points (one CAS call): a real point where they differ is a counterexample. */
async function sampled(a: string, b: string, vars: string[], ctx: Context): Promise<StepCheck> {
  const points = vars.length ? SAMPLES.map((_, k) => vars.map((__, j) => SAMPLES[(k + j * 2) % SAMPLES.length])) : [[]];
  const at = (e: string, p: number[]) => (vars.length ? `evalf(subst(${e},[${vars.join(",")}],[${p.join(",")}]),15)` : `evalf(${e},15)`);
  const res = await ctx.cas(`[${points.flatMap((p) => [at(a, p), at(b, p)]).join(",")}]`);
  const values = res.ok ? parseList(res.output) : null;
  if (!values || values.length !== points.length * 2) return unclear("Giac kunne ikke regne ut verdiene");
  let agree = 0;
  for (const [k, p] of points.entries()) {
    const va = toFloat(values[2 * k]);
    const vb = toFloat(values[2 * k + 1]);
    if (va === null || vb === null) continue;
    if (!close(va, vb)) {
      const where = vars.length ? ` for ${vars.map((v, j) => `${v} = ${fmt(p[j])}`).join(", ")}` : "";
      return wrong(`ulike verdier${where}: ${fmt(va)} mot ${fmt(vb)}`);
    }
    agree++;
  }
  return agree ? okay(vars.length ? "like i alle prøvepunkter" : "like tall") : unclear("Giac fikk ingen reelle verdier å sammenligne");
}

/** The denominators in a tree that depend on a variable: where it may be undefined. */
function denominators(n: CasNode): CasNode[] {
  const out: CasNode[] = [];
  for (const node of walk(n)) {
    if (node.t === "div" && freeNames(node.d).size) out.push(node.d);
    if (node.t === "pow" && freeNames(node.b).size && (node.e.t === "neg" || (node.e.t === "num" && node.e.text.startsWith("-")))) out.push(node.b);
  }
  return out;
}

/** The zeros of `a`'s denominators where `b` is defined: «x ≠ 2» for (x²−4)/(x−2) = x+2. */
async function domainNote(a: CasNode, b: CasNode, ctx: Context): Promise<StepCheck["domain"]> {
  const vars = [...freeNames(a)];
  const dens = denominators(a);
  if (vars.length !== 1 || !dens.length) return undefined;
  const v = vars[0];
  const solved = await ctx.cas(`[${dens.map((d) => `solve(${casText(d, ctx.defs)}=0,${v})`).join(",")}]`);
  const lists = solved.ok ? parseList(solved.output) : null;
  if (!lists) return undefined;
  const zeros = [...new Set(lists.flatMap((l) => parseList(l) ?? []))].filter((z) => {
    const parsed = parseExpr(z);
    return parsed.ok && !freeNames(parsed.node).size;
  });
  if (!zeros.length) return undefined;
  const there = await ctx.cas(`[${zeros.map((z) => `subst(${casText(b, ctx.defs)},${v}=${z})`).join(",")}]`);
  const values = there.ok ? parseList(there.output) : null;
  if (!values || values.length !== zeros.length) return undefined;
  const excluded = zeros.filter((_, i) => !/undef|infinity/.test(values[i]));
  return excluded.length ? { variable: v, excluded } : undefined;
}

/** Whether two expressions have the same value: exactly by simplify, else at sample points. */
async function sameValue(a: CasNode, b: CasNode, ctx: Context, withDomain: boolean): Promise<StepCheck> {
  const known = new Set(ctx.defs.keys());
  const problem = casProblem(a, known) ?? casProblem(b, known);
  if (problem) return unclear(problem);
  const A = casText(a, ctx.defs);
  const B = casText(b, ctx.defs);
  const exact = await ctx.cas(`simplify((${A})-(${B}))`);
  let check: StepCheck;
  if (exact.ok && exact.output.trim() === "0") check = okay("Giac forenkler differansen til 0");
  else {
    const vars = [...new Set([...freeNames(a), ...freeNames(b), ...(ctx.defs.size ? [VARIABLE] : [])])];
    check = await sampled(A, B, vars, ctx);
  }
  if (check.status !== "ok" || !withDomain) return check;
  const domain = await domainNote(a, b, ctx);
  return domain ? okay(`${check.detail}, for ${domain.variable} ≠ ${domain.excluded.join(", ")}`, domain) : check;
}

/** Each pair of neighbouring sides has the same value. */
async function valueChain(sides: CasNode[], ctx: Context, withDomain: boolean): Promise<StepCheck> {
  const checks = await Promise.all(sides.slice(1).map((s, i) => sameValue(sides[i], s, ctx, withDomain)));
  const bad = checks.find((c) => c.status === "feil");
  if (bad) return bad;
  const open = checks.find((c) => c.status === "uavklart");
  if (open) return open;
  const excluded = [...new Set(checks.flatMap((c) => c.domain?.excluded ?? []))];
  const variable = checks.find((c) => c.domain)?.domain?.variable ?? VARIABLE;
  return okay(checks.map((c) => c.detail).join("; "), excluded.length ? { variable, excluded } : undefined);
}

/** An equation, or «x = a or x = b», as one expression that is zero exactly where it holds. */
function zeroForm(n: CasNode, defs: Definitions): string | null {
  if (n.t === "rel" && n.xs.length === 2 && isEquality(n)) return `((${casText(n.xs[0], defs)})-(${casText(n.xs[1], defs)}))`;
  if (n.t === "logic" && n.ops.every((op) => op === "or")) {
    const parts = n.xs.map((x) => zeroForm(x, defs));
    return parts.every((p) => p !== null) ? parts.join("*") : null;
  }
  return null;
}

/** Whether the next equation has the same solutions as the one before it (one unknown). */
async function sameEquation(prev: CasNode, next: CasNode, ctx: Context): Promise<StepCheck> {
  const known = new Set(ctx.defs.keys());
  const problem = casProblem(prev, known) ?? casProblem(next, known);
  if (problem) return unclear(problem);
  const a = zeroForm(prev, ctx.defs);
  const b = zeroForm(next, ctx.defs);
  if (!a || !b) return unclear("ulikheter og blandede utsagn sjekkes ikke ennå");
  const first = await ctx.cas(`[simplify(${a}-${b}),simplify(${a}/${b})]`);
  const [diff, ratio] = (first.ok && parseList(first.output)) || [];
  if (diff === "0") return okay("samme likning");
  if (ratio && !["0", "undef", "infinity"].includes(ratio)) {
    const r = parseExpr(ratio);
    if (r.ok && !freeNames(r.node).size) return okay(`samme likning ganget med ${ratio}`);
  }
  const vars = [...new Set([...freeNames(prev), ...freeNames(next)])];
  if (vars.length !== 1) return unclear(`likning med ${vars.length} ukjente`);
  const v = vars[0];
  const solved = await ctx.cas(`[evalf(solve(${a}=0,${v}),15),evalf(solve(${b}=0,${v}),15)]`);
  const [sa, sb] = (solved.ok && parseList(solved.output)) || [];
  const la = sa !== undefined ? parseList(sa) : null;
  const lb = sb !== undefined ? parseList(sb) : null;
  if (!la || !lb) return unclear("Giac løste ikke likningene");
  const ra = la.map(toFloat).filter((x): x is number => x !== null);
  const rb = lb.map(toFloat).filter((x): x is number => x !== null);
  const has = (xs: number[], x: number) => xs.some((y) => close(x, y));
  if (ra.every((x) => has(rb, x)) && rb.every((x) => has(ra, x))) return okay(`samme løsninger: ${v} = ${fmtSet(ra)}`);
  // solve may give too few solutions (sin x = 0), so a difference is only a counterexample when inserting confirms it.
  const checks = [...ra.filter((x) => !has(rb, x)).map((x) => ({ x, f: b, other: "forrige steg, men ikke det nye" })), ...rb.filter((x) => !has(ra, x)).map((x) => ({ x, f: a, other: "det nye steget, men ikke det forrige" }))];
  const inserted = await ctx.cas(`[${checks.map((c) => `evalf(subst(${c.f},${v}=${c.x}),15)`).join(",")}]`);
  const values = (inserted.ok && parseList(inserted.output)) || [];
  for (const [i, c] of checks.entries()) {
    const value = values[i] !== undefined ? toFloat(values[i]) : null;
    if (value !== null && Math.abs(value) > 1e-6) return wrong(`${v} = ${fmt(c.x)} løser ${c.other} (løsninger ${fmtSet(ra)} mot ${fmtSet(rb)})`);
  }
  return unclear(`løsningene ser ulike ut (${fmtSet(ra)} mot ${fmtSet(rb)}), men innsetting avgjør ikke`);
}

export type StepOptions = {
  /** Functions defined earlier in the field (definitions()): f'(x) = … is checked against f. */
  defs?: Definitions;
  /** Role names the lines may use. */
  names?: ReadonlySet<string>;
};

/**
 * Checks one line against the line before it (null for the first line). What the line claims decides the check:
 *
 * - a continuation «= B»: B has the same value as the previous line's last side;
 * - f(x) = A = B, f'(x) = A, (x²)′ = A: each side has the same value, with f from `defs`; an undefined f is compared
 *   with a previous line that has the same left side;
 * - an equation after an equation: the same solutions;
 * - an expression after an expression: the same value, with a note on where the first is undefined.
 */
export async function checkStep(prev: string | null, next: string, cas: Cas, options: StepOptions = {}): Promise<StepCheck> {
  const ctx: Context = { cas, defs: options.defs ?? new Map() };
  const parsedNext = parseLine(next, { names: options.names });
  if (!parsedNext.ok) return unclear(parsedNext.message);
  const parsedPrev = prev === null ? null : parseLine(prev, { names: options.names });
  const P = parsedPrev?.ok ? parsedPrev.line.node : null;
  const N = parsedNext.line.node;

  if (parsedNext.line.lead) {
    if (!P) return unclear("linja fortsetter ingen linje");
    if (parsedNext.line.lead !== "=" || (N.t === "rel" && !isEquality(N))) return unclear("ulikheter sjekkes ikke ennå");
    return valueChain([lastSide(P), ...(N.t === "rel" ? N.xs : [N])], ctx, true);
  }
  if (N.t === "rel") {
    if (!isEquality(N)) return unclear("ulikheter sjekkes ikke ennå");
    const lhs = N.xs[0];
    if (isApplication(lhs)) {
      if (!casProblem(lhs, new Set(ctx.defs.keys()))) return valueChain(N.xs, ctx, false);
      if (P && isEquality(P) && keyOf(P.xs[0]) === keyOf(lhs)) return valueChain([lastSide(P), ...N.xs.slice(1)], ctx, false);
      return unclear("en ny definisjon; ingenting å sjekke den mot");
    }
    if (N.xs.length > 2) return valueChain(N.xs, ctx, false);
    if (P && ((isEquality(P) && P.xs.length === 2 && !isApplication(P.xs[0])) || P.t === "logic")) return sameEquation(P, N, ctx);
    return unclear("likningen følger ikke en likning");
  }
  if (N.t === "logic") return P ? sameEquation(P, N, ctx) : unclear("ingenting å sjekke mot");
  if (!P) return unclear("ingenting å sjekke mot");
  if (P.t === "rel" && !(isEquality(P) && isApplication(P.xs[0]))) return unclear("et uttrykk etter en likning sjekkes ikke");
  if (P.t === "logic") return unclear("et uttrykk etter en likning sjekkes ikke");
  return valueChain([lastSide(P), N], ctx, true);
}

/** Whether a student's answer has the fasit's value (a gap): exactly, else at sample points. */
export async function checkAnswer(answer: string, fasit: string, cas: Cas, options: StepOptions = {}): Promise<StepCheck> {
  const a = parseExpr(answer, { names: options.names });
  if (!a.ok) return unclear(a.message);
  const f = parseExpr(fasit, { names: options.names });
  if (!f.ok) return unclear(f.message);
  return sameValue(a.node, f.node, { cas, defs: options.defs ?? new Map() }, false);
}

/**
 * Whether a graph's hole is one: the curve is undefined at x and has a finite limit there. The height is the limit,
 * as Giac text: the board draws it and never writes it.
 */
export async function checkHole(curve: CasNode, x: string, cas: Cas): Promise<{ ok: true; y: string } | { ok: false; message: string }> {
  const at = parseExpr(x);
  if (!at.ok) return { ok: false, message: at.message };
  const f = casText(curve);
  const X = casText(at.node);
  const res = await cas(`[subst(${f},${VARIABLE}=${X}),limit(${f},${VARIABLE},${X})]`);
  const [value, limit] = (res.ok && parseList(res.output)) || [];
  if (value === undefined || limit === undefined) return { ok: false, message: "Giac kunne ikke regne ut hullet" };
  if (!/undef|infinity/.test(value)) return { ok: false, message: `kurven er definert i x = ${x}, så der er det ikke noe hull` };
  if (/undef|infinity/.test(limit)) return { ok: false, message: `kurven har ingen endelig grenseverdi i x = ${x} (bruk asymptote)` };
  return { ok: true, y: limit };
}
