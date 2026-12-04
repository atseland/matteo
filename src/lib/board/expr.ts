/**
 * Expressions on the board: Giac syntax read into a tree by the printer's own parser (src/lib/math/cas-latex.ts),
 * never evaluated as code. This module checks what the tree may hold (known functions, plain names, numbers within
 * ±10⁶, no `:=`), writes it back as Giac text for the CAS and for comparing subtrees, names each node's children with
 * the path segment the board addresses them by, and evaluates a tree with closed functions (for plotting).
 */
import { parseCas, type CasNode } from "@/lib/math/cas-latex";
import type { CasText } from "./cas";

export type { CasNode };

/** The gap a line may hold for the student to fill, as the model writes it. */
export const GAP = "□";
/** The gap inside the tree: a name no student or model writes. */
export const GAP_NAME = "_luke";

/** The variable functions and role expressions are written in. */
export const VARIABLE = "x";

/** Names that stand for a number. */
export const CONSTANTS: ReadonlySet<string> = new Set(["pi", "e", "i", "infinity", "inf"]);

/** Functions with a meaning of their own: the CAS knows them, the printer prints them, speech reads them. */
export const MATH_FUNCTIONS: ReadonlySet<string> = new Set([
  "sin", "cos", "tan", "cot", "asin", "acos", "atan", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
  "ln", "log", "log10", "lg", "exp", "sqrt", "abs", "nthroot", "surd", "logb", "floor", "ceil",
]);

/** Notation the board may show that the CAS also reads: a derivative, a limit, an integral, a sum, a dot product. */
export const NOTATION_COMMANDS: ReadonlySet<string> = new Set(["diff", "limit", "int", "sum", "dot", "norm"]);

const GREEK = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "theta", "lambda", "mu", "sigma", "phi", "omega", "Delta",
]);

const MAX_NUMBER = 1e6;

export type ParseResult = { ok: true; node: CasNode } | { ok: false; message: string };

export type ParseOptions = {
  /** Extra names the expression may use, as a variable or as a function: the tutor's roles (ytre, indre). */
  names?: ReadonlySet<string>;
  /** Whether the expression may hold the gap □. */
  gap?: boolean;
};

/**
 * Reads a Giac expression for the board. The message (Norwegian, for the model's correction round) says what to write
 * instead. Implicit products (2x) are read as Giac reads them.
 */
export function parseExpr(source: string, options: ParseOptions = {}): ParseResult {
  const text = source.trim();
  if (!text) return { ok: false, message: "uttrykket er tomt" };
  if (text.includes(GAP) && !options.gap) return { ok: false, message: `${GAP} kan bare stå i en luke` };
  if (/:=|;/.test(text)) return { ok: false, message: `«${text}» har := eller ; (skriv ett uttrykk, uten tilordning)` };
  const node = parseCas(options.gap ? text.replaceAll(GAP, ` ${GAP_NAME} `) : text);
  if (!node) return { ok: false, message: `«${text}» kan ikke leses som et uttrykk (skriv Giac-syntaks med *, f.eks. 2*x*e^x)` };
  const problem = nodeProblem(node, options.names ?? new Set());
  return problem ? { ok: false, message: `«${text}»: ${problem}` } : { ok: true, node };
}

/** The first thing in a tree the board doesn't allow, or null. */
/** How many arguments each function takes (min, max); one-letter and role functions take 1–4, the rest one. */
const ARITY: Readonly<Record<string, [number, number]>> = {
  nthroot: [2, 2], surd: [2, 2], logb: [2, 2], dot: [2, 2], diff: [1, 3], limit: [2, 4], int: [2, 4], sum: [2, 4],
};

/** Why a call has the wrong number of arguments, or null. */
export function arityProblem(name: string, count: number, known = false): string | null {
  const [min, max] = Object.hasOwn(ARITY, name) ? ARITY[name] : MATH_FUNCTIONS.has(name) || NOTATION_COMMANDS.has(name) || !known ? [1, 1] : [1, 4];
  if (count >= min && count <= max) return null;
  const takes = min === max ? `${min}` : `${min}–${max}`;
  return `${name} tar ${takes} ${max === 1 ? "argument" : "argumenter"}, ikke ${count}`;
}

function nodeProblem(n: CasNode, names: ReadonlySet<string>): string | null {
  switch (n.t) {
    case "num": {
      const value = Number(n.text);
      if (!Number.isFinite(value) || Math.abs(value) > MAX_NUMBER) return `tallet ${n.text} er utenfor ±10⁶`;
      return null;
    }
    case "sym":
      // R1 is real-only: i would make a side complex, and the checks assume real values.
      if (n.name === "i") return "i (den imaginære enheten) hører ikke til R1; tavla regner bare med reelle tall";
      return nameAllowed(n.name, names) ? null : `ukjent navn «${n.name}» (skriv gangetegn mellom bokstaver: a*b)`;
    case "call": {
      if (!(MATH_FUNCTIONS.has(n.name) || NOTATION_COMMANDS.has(n.name) || /^[a-zA-Z]$/.test(n.name) || names.has(n.name))) {
        return `«${n.name}» kan ikke stå i et uttrykk på tavla (koden regner ut det som skal regnes)`;
      }
      const arity = arityProblem(n.name, n.args.length, true);
      if (arity) return arity;
      break;
    }
    case "rel":
      if (n.ops.includes(":=")) return "tilordning (:=) er ikke lov";
      break;
    case "range":
      return "områder (a..b) er ikke lov";
  }
  for (const c of children(n)) {
    const problem = nodeProblem(c.node, names);
    if (problem) return problem;
  }
  return null;
}

function nameAllowed(name: string, names: ReadonlySet<string>): boolean {
  return (
    name === GAP_NAME ||
    CONSTANTS.has(name) ||
    GREEK.has(name) ||
    names.has(name) ||
    // x, a, x1, x_1, A
    /^[A-Za-z](_?\d{1,2})?$/.test(name)
  );
}

/** A line can continue the one before it: «= 2*x*e^x» has no left side of its own. */
export type ParsedLine = { node: CasNode; lead: string | null };

const LEADS = ["<=", ">=", "!=", "=", "<", ">", "≤", "≥", "≠"];
const LEAD_ASCII: Record<string, string> = { "≤": "<=", "≥": ">=", "≠": "!=" };

/** Reads a board line: an expression, a relation or a chain (a=b=c), or a continuation that starts with its sign. */
export function parseLine(source: string, options: ParseOptions = {}): { ok: true; line: ParsedLine } | { ok: false; message: string } {
  const text = source.trim();
  const lead = LEADS.find((op) => text.startsWith(op) && !(op === "=" && text.startsWith("==")));
  const parsed = parseExpr(lead ? text.slice(lead.length) : text, options);
  if (!parsed.ok) return parsed;
  return { ok: true, line: { node: parsed.node, lead: lead ? (LEAD_ASCII[lead] ?? lead) : null } };
}

/** A node's children with the path segment each is addressed by, in reading order. */
export function children(n: CasNode): { seg: string; node: CasNode }[] {
  switch (n.t) {
    case "rel":
      return n.xs.map((node, i) => ({ seg: n.xs.length === 2 ? (i === 0 ? "v" : "h") : `s${i + 1}`, node }));
    case "logic":
      return n.xs.map((node, i) => ({ seg: `l${i + 1}`, node }));
    case "add":
      return n.terms.map((term, i) => ({ seg: `t${i + 1}`, node: term.x }));
    case "mul":
      return n.factors.map((node, i) => ({ seg: `f${i + 1}`, node }));
    case "div":
      return [
        { seg: "n", node: n.n },
        { seg: "d", node: n.d },
      ];
    case "pow":
      // The e in eˣ is not something to point at on its own; its exponent is.
      return n.b.t === "sym" && n.b.name === "e"
        ? [{ seg: "e", node: n.e }]
        : [
            { seg: "b", node: n.b },
            { seg: "e", node: n.e },
          ];
    case "call":
      return n.args.map((node, i) => ({ seg: `a${i + 1}`, node }));
    case "neg":
    case "fact":
      return [{ seg: "o", node: n.x }];
    case "prime":
      return [{ seg: "i", node: n.x }];
    case "list":
      return n.items.map((node, i) => ({ seg: `k${i + 1}`, node }));
    case "range":
      return [
        { seg: "a", node: n.from },
        { seg: "b", node: n.to },
      ];
    default:
      return [];
  }
}

/** The tree with `f` applied to each child. */
export function mapChildren(n: CasNode, f: (c: CasNode) => CasNode): CasNode {
  switch (n.t) {
    case "rel":
    case "logic":
      return { ...n, xs: n.xs.map(f) };
    case "add":
      return { ...n, terms: n.terms.map((t) => ({ minus: t.minus, x: f(t.x) })) };
    case "mul":
      return { ...n, factors: n.factors.map(f) };
    case "div":
      return { ...n, n: f(n.n), d: f(n.d) };
    case "pow":
      return { ...n, b: f(n.b), e: f(n.e) };
    case "call":
      return { ...n, args: n.args.map(f) };
    case "neg":
    case "fact":
    case "prime":
      return { ...n, x: f(n.x) };
    case "list":
      return { ...n, items: n.items.map(f) };
    case "range":
      return { ...n, from: f(n.from), to: f(n.to) };
    default:
      return n;
  }
}

/** Every node below and including `n`. */
export function* walk(n: CasNode): Generator<CasNode> {
  yield n;
  for (const c of children(n)) yield* walk(c.node);
}

/** The free names in a tree (not constants, not the gap). */
export function freeNames(n: CasNode): Set<string> {
  const found = new Set<string>();
  for (const node of walk(n)) if (node.t === "sym" && !CONSTANTS.has(node.name) && node.name !== GAP_NAME) found.add(node.name);
  return found;
}

/** Binding power, for writing Giac with just the brackets it needs. */
function level(n: CasNode): number {
  switch (n.t) {
    case "logic":
      return 0;
    case "rel":
      return 1;
    case "range":
      return 2;
    case "add":
      return 3;
    case "neg":
      return 4;
    case "mul":
    case "div":
      return 5;
    case "pow":
      return 6;
    default:
      return 7;
  }
}

/**
 * A tree as Giac text, with just the brackets it needs: what the model sees in candidate lists and what subtrees are
 * compared by. Not for the CAS: use toCas.
 */
export function toGiac(n: CasNode): string {
  const w = (c: CasNode, min: number) => (level(c) < min ? `(${toGiac(c)})` : toGiac(c));
  switch (n.t) {
    case "num":
      return n.text;
    case "sym":
      return n.name === GAP_NAME ? GAP : n.name + "'".repeat(n.primes);
    case "neg":
      return `-${w(n.x, 5)}`;
    case "add":
      return n.terms
        .map((t, i) => {
          if (i === 0) return t.minus ? `-${w(t.x, 5)}` : toGiac(t.x);
          if (!t.minus && t.x.t === "add" && t.x.run) return t.x.terms[0].minus ? toGiac(t.x) : `+${toGiac(t.x)}`;
          return `${t.minus ? "-" : "+"}${w(t.x, t.minus ? 5 : 4)}`;
        })
        .join("");
    case "mul":
      return n.factors.map((f) => (f.t === "mul" && f.run ? toGiac(f) : w(f, 6))).join("*");
    case "div":
      return `${w(n.n, 6)}/${w(n.d, 6)}`;
    case "pow":
      return `${w(n.b, 7)}^${w(n.e, 7)}`;
    case "call":
      return `${n.name}${"'".repeat(n.primes)}(${n.args.map(toGiac).join(",")})`;
    case "prime":
      return `(${toGiac(n.x)})${"'".repeat(n.n)}`;
    case "fact":
      return `${w(n.x, 7)}!`;
    case "list":
      return `[${n.items.map(toGiac).join(",")}]`;
    case "range":
      return `${toGiac(n.from)}..${toGiac(n.to)}`;
    case "rel":
      return n.xs.map((x, i) => (i === 0 ? toGiac(x) : `${n.ops[i - 1] === "==" ? "=" : n.ops[i - 1]}${toGiac(x)}`)).join("");
    case "logic":
      return n.xs.map((x, i) => (i === 0 ? toGiac(x) : ` ${n.ops[i - 1]} ${toGiac(x)}`)).join("");
  }
}

/** A number as an exact Giac value: 0.25 is (25/100), 1.5e-5 is (15/10^6). Floats would make simplify inexact. */
function exactNumber(text: string): string {
  const m = /^(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!m) return text;
  const [, whole, frac, exp] = m;
  const digits = `${whole}${frac}`.replace(/^0+(?=\d)/, "") || "0";
  const scale = frac.length - Number(exp ?? 0);
  if (scale === 0) return digits;
  return scale > 0 ? `(${digits}/10^${scale})` : `(${digits}*10^${-scale})`;
}

/** The board's own functions, f(x) = …: a name and its body in x. */
export type Definitions = ReadonlyMap<string, CasNode>;

/**
 * What a tree's names mean to the CAS: the board's functions (any id the language allows, written out), roles by name
 * (u, u') to their expressions, and a graph's parameters (any id, hh too) at their current values. Declared names
 * never reach Giac as names, so they can't collide with a Giac command.
 */
export type CasEnv = { defs?: Definitions; roles?: ReadonlyMap<string, CasNode>; params?: ReadonlyMap<string, number> };

/** A number as a tree, read back exactly as the same float; a minus as a neg. */
export function numberNode(v: number): CasNode {
  if (!Number.isFinite(v)) throw new Refused("verdien er ikke et tall");
  // The shortest decimal that reads back as the same float (1.0000000000001, 1e-7): the CAS gets the number the plot
  // uses, not a rounded one.
  const num: CasNode = { t: "num", text: String(Math.abs(v)) };
  return v < 0 ? { t: "neg", x: num } : num;
}

/** Names the CAS may see as variables: one letter (with an index), Greek letters, and the constants. */
const CAS_NAME = /^[A-Za-z](_?\d{1,2})?$/;
const CAS_RELATIONS = new Set(["=", "==", "!=", "<", "<=", ">", ">="]);

class Refused extends Error {}

/**
 * The only way a tree becomes Giac text (the CAS boundary): every name is checked against the allowlist (the maths
 * functions, the board's notation, the board's own f(x) = …, plain variable names) and role names are resolved to
 * their expressions first, so no name the model chose can reach Giac as a command. The text is fully bracketed,
 * numbers are exact, a prime after brackets is diff, and f'(2) is subst(diff(body,x),x=2).
 */
export function toCas(n: CasNode, env: CasEnv = {}): { ok: true; text: CasText } | { ok: false; message: string } {
  try {
    const text = serialise(n, env, 0, { left: CAS_BUDGET });
    if (text.length > CAS_MAX_LENGTH) throw new Refused("uttrykket blir for stort for CAS");
    return { ok: true, text: text as CasText };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
}

/**
 * How many nodes one tree may grow to when roles and the board's functions are written out (shared by the whole
 * expansion, so f(f(f(x))) can't multiply the work before the CAS sees it), and the longest text the CAS gets.
 */
const CAS_BUDGET = 2000;
const CAS_MAX_LENGTH = 4000;

type Budget = { left: number };

function spend(budget: Budget) {
  if (--budget.left < 0) throw new Refused("uttrykket blir for stort når funksjonene skrives ut");
}

function serialise(n: CasNode, env: CasEnv, depth: number, budget: Budget): string {
  if (depth > 8) throw new Refused("rollene og funksjonene viser til hverandre for dypt");
  spend(budget);
  const c = (m: CasNode) => serialise(m, env, depth, budget);
  switch (n.t) {
    case "num":
      if (!/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(n.text)) throw new Refused(`tallet ${n.text} kan ikke leses`);
      return exactNumber(n.text);
    case "sym": {
      if (n.name === GAP_NAME) throw new Refused("uttrykket har en luke");
      const role = env.roles?.get(n.name + "'".repeat(n.primes));
      // A role's expression is serialised without the roles, so roles can't refer to each other in a loop.
      if (role) return `(${serialise(role, { defs: env.defs, params: env.params }, depth + 1, budget)})`;
      const param = n.primes ? undefined : env.params?.get(n.name);
      if (param !== undefined) return `(${serialise(numberNode(param), {}, depth, budget)})`;
      if (n.primes) throw new Refused(`${n.name}${"'".repeat(n.primes)} er ikke definert`);
      if (n.name === "i") throw new Refused("i (den imaginære enheten) hører ikke til R1");
      if (CONSTANTS.has(n.name)) return n.name === "inf" ? "infinity" : n.name;
      if (!GREEK.has(n.name) && !CAS_NAME.test(n.name)) throw new Refused(`navnet ${n.name} er ikke definert`);
      return n.name;
    }
    case "neg":
      return `(-${c(n.x)})`;
    case "add":
      return `(${n.terms.map((t, i) => `${t.minus ? "-" : i === 0 ? "" : "+"}${c(t.x)}`).join("")})`;
    case "mul":
      return `(${n.factors.map(c).join("*")})`;
    case "div":
      return `(${c(n.n)}/${c(n.d)})`;
    case "pow": {
      // An odd root is Giac's real root (surd), as on the plot and in a textbook: (-8)^(2/3) is surd(-8,3)^2 = 4.
      const r = rationalExponent(n.e);
      if (r && r.q > 1 && r.q % 2 === 1) return r.p === 1 ? `surd(${c(n.b)},${r.q})` : `(surd(${c(n.b)},${r.q})^(${r.p}))`;
      return `(${c(n.b)}^${c(n.e)})`;
    }
    case "call": {
      const body = env.defs?.get(n.name);
      if (body && n.args.length === 1) {
        let inner = serialise(body, { defs: env.defs, params: env.params }, depth + 1, budget);
        for (let i = 0; i < n.primes; i++) inner = `diff(${inner},${VARIABLE})`;
        const arg = n.args[0];
        return arg.t === "sym" && arg.name === VARIABLE && !arg.primes ? `(${inner})` : `subst(${inner},${VARIABLE}=${c(arg)})`;
      }
      if (n.primes || !(MATH_FUNCTIONS.has(n.name) || NOTATION_COMMANDS.has(n.name))) {
        throw new Refused(`funksjonen ${n.name}${"'".repeat(n.primes)} er ikke definert`);
      }
      const arity = arityProblem(n.name, n.args.length);
      if (arity) throw new Refused(arity);
      return `${n.name}(${n.args.map(c).join(",")})`;
    }
    case "prime": {
      let inner = c(n.x);
      for (let i = 0; i < n.n; i++) inner = `diff(${inner},${VARIABLE})`;
      return inner;
    }
    case "fact":
      return `(${c(n.x)}!)`;
    case "list":
      return `[${n.items.map(c).join(",")}]`;
    case "range":
      throw new Refused("områder (a..b) er ikke lov");
    case "rel":
      if (!n.ops.every((op) => CAS_RELATIONS.has(op))) throw new Refused("relasjonen er ikke lov");
      return n.xs.map((x, i) => (i === 0 ? c(x) : `${n.ops[i - 1] === "==" ? "=" : n.ops[i - 1]}${c(x)}`)).join("");
    case "logic":
      return n.xs.map((x, i) => (i === 0 ? c(x) : ` ${n.ops[i - 1] === "and" ? "and" : "or"} ${c(x)}`)).join("");
  }
}

/**
 * A tree with role names replaced by their expressions and the board's functions written out where that is a tree
 * (f(a) is the body with x = a; a derivative f'(a) is left for the checks, which ask the CAS for it). Shares the CAS
 * budget, so a definition that refers to itself over and over is refused early. Throws nothing: an error message.
 */
export function expandNames(n: CasNode, env: CasEnv): { ok: true; node: CasNode } | { ok: false; message: string } {
  const budget = { left: CAS_BUDGET };
  const go = (m: CasNode, depth: number): CasNode => {
    if (depth > 8) throw new Refused("rollene og funksjonene viser til hverandre for dypt");
    spend(budget);
    if (m.t === "sym") {
      const role = env.roles?.get(m.name + "'".repeat(m.primes));
      if (role) return go(role, depth + 1);
      const param = m.primes ? undefined : env.params?.get(m.name);
      return param !== undefined ? numberNode(param) : m;
    }
    if (m.t === "call") {
      const args = m.args.map((a) => go(a, depth));
      const body = env.defs?.get(m.name);
      if (body && m.primes === 0 && args.length === 1) return go(replaceVariable(body, args[0]), depth + 1);
      return { ...m, args };
    }
    return mapChildren(m, (c) => go(c, depth));
  };
  try {
    return { ok: true, node: go(n, 0) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
}

/** The tree with the variable x replaced by `by` (a function's body at an argument). */
export function replaceVariable(n: CasNode, by: CasNode): CasNode {
  if (n.t === "sym" && n.name === VARIABLE && !n.primes) return by;
  return mapChildren(n, (c) => replaceVariable(c, by));
}

/**
 * The comparison key of a tree: products and sums are flattened (2*x*e^x is the same key however it was grouped or
 * which runs it holds), a minus term is a minus, and exp(a) is e^a. Order is kept: `del` quotes the line as written.
 */
export function keyOf(n: CasNode): string {
  return toGiac(normalise(n));
}

function normalise(n: CasNode): CasNode {
  const m = mapChildren(n, normalise);
  if (m.t === "call" && m.name === "exp" && m.primes === 0 && m.args.length === 1) {
    return { t: "pow", b: { t: "sym", name: "e", primes: 0 }, e: m.args[0] };
  }
  if (m.t === "mul") return { t: "mul", factors: m.factors.flatMap((f) => (f.t === "mul" ? f.factors : [f])) };
  if (m.t === "add") {
    const terms: { minus: boolean; x: CasNode }[] = [];
    for (const term of m.terms) {
      const inner = term.x.t === "add" && term.x.run ? term.x.terms.map((t) => ({ minus: term.minus !== t.minus, x: t.x })) : [term];
      for (const t of inner) terms.push(t.x.t === "neg" ? { minus: !t.minus, x: t.x.x } : t);
    }
    return { t: "add", terms };
  }
  return m;
}

/** The node as an add's signed terms after normalising: what a sum run is matched by. */
export function signedTerms(n: CasNode): { minus: boolean; key: string }[] {
  const m = normalise(n);
  if (m.t !== "add") return [m.t === "neg" ? { minus: true, key: keyOf(m.x) } : { minus: false, key: keyOf(m) }];
  return m.terms.map((t) => ({ minus: t.minus, key: keyOf(t.x) }));
}

/** The node as a product's factors after normalising: what a product run is matched by. */
export function factorKeys(n: CasNode): string[] {
  const m = normalise(n);
  return m.t === "mul" ? m.factors.map(keyOf) : [keyOf(m)];
}

/** An exponent as a reduced fraction of whole numbers (2, 0.5, 2/3, -1/3, -(4/6) is -2/3, 2-1 is 1), or null. */
export function rationalExponent(n: CasNode): { p: number; q: number } | null {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const make = (p: number, q: number): { p: number; q: number } | null => {
    if (!q || !Number.isSafeInteger(p) || !Number.isSafeInteger(q)) return null;
    const g = Math.abs(gcd(p, q)) || 1;
    const sign = q < 0 ? -1 : 1;
    return { p: (sign * p) / g, q: (sign * q) / g };
  };
  // Constant arithmetic of rationals (2 − 1, 1/2 + 1, 3·(1/2)) is the number it makes.
  const sum = (a: { p: number; q: number }, b: { p: number; q: number }) => make(a.p * b.q + b.p * a.q, a.q * b.q);
  const product = (a: { p: number; q: number }, b: { p: number; q: number }) => make(a.p * b.p, a.q * b.q);
  switch (n.t) {
    case "neg": {
      const r = rationalExponent(n.x);
      return r && { p: -r.p, q: r.q };
    }
    case "num": {
      if (!/^\d+(\.\d+)?$/.test(n.text)) return null;
      const [a, b = ""] = n.text.split(".");
      if (b.length > 9) return null;
      return make(Number(a + b), 10 ** b.length);
    }
    case "div": {
      const [a, b] = [rationalExponent(n.n), rationalExponent(n.d)];
      return a && b && b.p ? product(a, { p: b.q, q: b.p }) : null;
    }
    case "add": {
      let total: { p: number; q: number } | null = { p: 0, q: 1 };
      for (const term of n.terms) {
        const r = rationalExponent(term.x);
        if (!r || !total) return null;
        total = sum(total, term.minus ? { p: -r.p, q: r.q } : r);
      }
      return total;
    }
    case "mul": {
      let total: { p: number; q: number } | null = { p: 1, q: 1 };
      for (const factor of n.factors) {
        const r = rationalExponent(factor);
        if (!r || !total) return null;
        total = product(total, r);
      }
      return total;
    }
    default:
      return null;
  }
}

const UNARY: Record<string, (v: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, cot: (v) => 1 / Math.tan(v),
  asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  ln: Math.log, log: Math.log, log10: Math.log10, lg: Math.log10, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs,
  floor: Math.floor, ceil: Math.ceil,
};

/**
 * A tree's value for given names, with closed functions only (no eval): what plots and the pointer's nearest curve
 * use. `functions` are the board's own (f(x) = …). NaN where undefined or unknown; the CAS has the exact answer.
 */
export function evaluate(
  n: CasNode,
  scope: Readonly<Record<string, number>>,
  functions: Readonly<Record<string, (v: number) => number>> = {},
): number {
  const ev = (c: CasNode) => evaluate(c, scope, functions);
  switch (n.t) {
    case "num":
      return Number(n.text);
    case "sym":
      if (n.primes) return NaN;
      if (Object.hasOwn(scope, n.name)) return scope[n.name];
      return n.name === "e" ? Math.E : n.name === "pi" ? Math.PI : n.name === "infinity" || n.name === "inf" ? Infinity : NaN;
    case "neg":
      return -ev(n.x);
    case "add":
      return n.terms.reduce((s, t) => s + (t.minus ? -1 : 1) * ev(t.x), 0);
    case "mul":
      return n.factors.reduce((p, f) => p * ev(f), 1);
    case "div": {
      const d = ev(n.d);
      return d === 0 ? NaN : ev(n.n) / d;
    }
    case "pow": {
      const b = ev(n.b);
      const e = ev(n.e);
      // A negative base with a rational exponent p/q, q odd, is the real root, as in a textbook: (-8)^(2/3) is
      // ((-8)^(1/3))^2 = 4, and (-8)^(1/3) is -2. With q even there is no real value.
      if (b < 0 && !Number.isInteger(e)) {
        const r = rationalExponent(n.e);
        if (!r || r.q % 2 === 0) return NaN;
        return (r.p % 2 === 0 ? 1 : -1) * Math.pow(-b, r.p / r.q);
      }
      return Math.pow(b, e);
    }
    case "call": {
      if (n.primes) return NaN;
      if (n.args.length === 1) {
        const f = Object.hasOwn(UNARY, n.name) ? UNARY[n.name] : Object.hasOwn(functions, n.name) ? functions[n.name] : undefined;
        return f ? f(ev(n.args[0])) : NaN;
      }
      if ((n.name === "nthroot" || n.name === "surd") && n.args.length === 2) {
        const [v, k] = n.args.map(ev);
        return v < 0 && k % 2 === 1 ? -Math.pow(-v, 1 / k) : Math.pow(v, 1 / k);
      }
      if (n.name === "logb" && n.args.length === 2) return Math.log(ev(n.args[0])) / Math.log(ev(n.args[1]));
      return NaN;
    }
    case "fact": {
      const v = ev(n.x);
      if (!Number.isInteger(v) || v < 0 || v > 170) return NaN;
      let p = 1;
      for (let k = 2; k <= v; k++) p *= k;
      return p;
    }
    default:
      return NaN;
  }
}
