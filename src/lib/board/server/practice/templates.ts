/**
 * The practice templates: a small library of R1 task kinds code can make a variant of («Prøv en lignende»). Each
 * template draws its parameters from small sets chosen so the answers stay nice, builds the task as board actions
 * (the same language the tutor writes, run by the same executor), and computes the answer with the CAS: the model
 * never writes a number of it. A level is the template one step harder (level 1 is the kind of task the examples
 * have; 2 and 3 add a term, a factor or an inner function).
 *
 * Pure apart from the CAS, which is passed in: the CAS computes every answer and checks that it is what the
 * parameters promise (one real solution, an integer limit, a top point where the sign chart says).
 */
import { casToLatex } from "@/lib/math/cas-latex";
import { casList, giac, parseList, type Cas, type CasText } from "../../cas";
import { parseExpr, toCas, toGiac, VARIABLE, walk, type CasNode } from "../../expr";
import type { Action } from "../../lang";

export const TEMPLATE_IDS = [
  "produkt-exp",
  "produkt-ln",
  "produkt-trig",
  "kjerne-exp",
  "kjerne-ln",
  "kjerne-potens",
  "kvotient",
  "eksp-likning",
  "log-likning",
  "grense-hull",
  "tangent",
  "fortegnslinje",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const MAX_LEVEL = 3;
export type Level = 1 | 2 | 3;

export const isTemplateId = (s: unknown): s is TemplateId => typeof s === "string" && (TEMPLATE_IDS as readonly string[]).includes(s);

/** A task code made: what goes on the board, and what identifies it (never the same twice in a conversation). */
export type Variant = {
  /** The task's own expression, as Giac (with the point for a tangent): what «the same variant» means. */
  key: string;
  /** The task as the student reads it on the board: words, and maths in $…$ (LaTeX code made). */
  task: string;
  /** The board's actions after «tøm»: the task, the working area, the roles, the gap with its fasit. */
  actions: Action[];
  /** The gap's fasit, as Giac (computed by the CAS). */
  fasit: string;
};

/** Random integers; replaceable in tests. */
export type Rng = (n: number) => number;
export const randomRng: Rng = (n) => Math.floor(Math.random() * n);
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[rng(xs.length)];

type Template = {
  id: TemplateId;
  /** What the tutor reads the task is about («produktregelen»). */
  topic: string;
  /** Draws one variant at a level, or null when the CAS couldn't make it nice (another draw is tried). */
  draw(level: Level, rng: Rng, cas: Cas): Promise<Variant | null>;
};

// --- the CAS ------------------------------------------------------------------------------------------------------

/** Code's own expression, through the board's boundary (every name checked) to the CAS. */
function casText(expr: string): CasText {
  const parsed = parseExpr(expr);
  if (!parsed.ok) throw new Error(`practice: ${parsed.message}`);
  const text = toCas(parsed.node);
  if (!text.ok) throw new Error(`practice: ${text.message}`);
  return text.text;
}

/** Code's own expression as the board writes it (code-made, so it always reads). */
function norm(expr: string): string {
  const parsed = parseExpr(expr);
  if (!parsed.ok) throw new Error(`practice: ${parsed.message}`);
  return toGiac(parsed.node);
}

/** A polynomial from its coefficients, highest degree first, without the terms that are 0. */
function poly(...cs: number[]): string {
  const terms = cs
    .map((c, i) => ({ c, n: cs.length - 1 - i }))
    .filter((t) => t.c !== 0)
    .map(({ c, n }) => (n === 0 ? String(c) : coef(c, power(n))));
  return norm(terms.join("+").replace(/\+-/g, "-") || "0");
}

/** The CAS's output read back as the board's Giac (exp(x) as e^x), or null when it doesn't read. */
function readBack(output: string): string | null {
  const parsed = parseExpr(output.trim().replace(/\bexp\(/g, "e^("));
  return parsed.ok ? toGiac(parsed.node) : null;
}

async function run(cas: Cas, expr: CasText): Promise<string | null> {
  const res = await cas(expr);
  return res.ok ? res.output.trim() : null;
}

/** The derivative as Giac writes it straight from the rules (simplifying turns sin into half-angle tangents). */
async function derivative(cas: Cas, f: string): Promise<string | null> {
  const out = await run(cas, giac`diff(${casText(f)},x)`);
  return out === null ? null : readBack(out);
}

/** Whether two expressions are equal (their difference simplifies to 0). */
async function equal(cas: Cas, a: string, b: string): Promise<boolean> {
  return (await run(cas, giac`simplify((${casText(a)})-(${casText(b)}))`)) === "0";
}

/** An integer value, or null. */
async function integer(cas: Cas, expr: CasText): Promise<number | null> {
  const out = await run(cas, expr);
  return out !== null && /^-?\d+$/.test(out) ? Number(out) : null;
}

/** Code's own expression as a tree (code-made, so it always reads). */
function node(expr: string): CasNode {
  const parsed = parseExpr(expr);
  if (!parsed.ok) throw new Error(`practice: ${parsed.message}`);
  return parsed.node;
}

/** Arithmetic on numbers only (1/10^10, −3). */
const constant = (n: CasNode) => [...walk(n)].every((m) => m.t === "num" || m.t === "neg" || m.t === "add" || m.t === "mul" || m.t === "div" || m.t === "pow");

/** A polynomial in x: sums and products of x and numbers, whole powers, divided by numbers only. */
function polynomial(n: CasNode): boolean {
  if (constant(n)) return true;
  switch (n.t) {
    case "sym":
      return n.name === VARIABLE && n.primes === 0;
    case "neg":
      return polynomial(n.x);
    case "add":
      return n.terms.every((t) => polynomial(t.x));
    case "mul":
      return n.factors.every(polynomial);
    case "div":
      return polynomial(n.n) && constant(n.d);
    case "pow":
      return polynomial(n.b) && n.e.t === "num" && /^\d+$/.test(n.e.text);
    default:
      return false;
  }
}

/** An exact rational number as Giac writes it (6, −1/2): a finite limit, not infinity or undef. */
const RATIONAL = /^-?\d+(\/\d+)?$/;

/**
 * A limit factoring and cancelling solves (the `grense-hull` task): num/den with both polynomials, at a finite point
 * where substituting gives exactly 0/0, and the limit an exact number (for a rational function that is the limit from
 * both sides). Its key: the numerator and the denominator each as the CAS normalises it, never the fraction (normalising
 * that would cancel the hole), so (−9 + x²)/(x − 3) is the same task as (x² − 9)/(x − 3). The denominator x − r of a
 * variant fixes its point, so the key needs no point. Null when it is no such task, or the CAS can't tell. One CAS call.
 */
export async function holeLimit(num: CasNode, den: CasNode, at: CasNode, cas: Cas): Promise<{ key: string; limit: string } | null> {
  // A finite number as the point: no inf, no x, no name.
  if (!polynomial(num) || !polynomial(den) || [...walk(at)].some((m) => m.t === "sym" || m.t === "call")) return null;
  const [n, d, a] = [toCas(num), toCas(den), toCas(at)];
  if (!n.ok || !d.ok || !a.ok) return null;
  const x = VARIABLE as CasText;
  const out = await run(
    cas,
    casList([
      giac`subst(${n.text},${x}=${a.text})`,
      giac`subst(${d.text},${x}=${a.text})`,
      giac`limit((${n.text})/(${d.text}),${x},${a.text})`,
      giac`normal(${n.text})`,
      giac`normal(${d.text})`,
    ])
  );
  const list = out === null ? null : parseList(out);
  if (!list || list.length !== 5) return null;
  const [atNum, atDen, limit, normNum, normDen] = list;
  if (atNum !== "0" || atDen !== "0" || !RATIONAL.test(limit)) return null;
  const [top, bottom] = [readBack(normNum), readBack(normDen)];
  const key = top && bottom ? parseExpr(`(${top})/(${bottom})`) : null;
  return key?.ok ? { key: toGiac(key.node), limit } : null;
}

// --- writing ------------------------------------------------------------------------------------------------------

const tex = (giacExpr: string) => casToLatex(giacExpr) ?? giacExpr;
/** A sum term by term: x^2 + b with the sign of b (+ -3 never). */
const plus = (b: number) => (b < 0 ? `-${-b}` : `+${b}`);
/** A coefficient in front of a term: 1 is left out, −1 is a minus. */
const coef = (a: number, term: string) => (a === 1 ? term : a === -1 ? `-${term}` : `${a}*${term}`);
const expE = (c: number) => (c === 1 ? "e" : `e^${c}`);
const power = (n: number) => (n === 1 ? "x" : `x^${n}`);

/** The working area of a derivative task: the rule (with its roles), the function, and the gap for f′(x). */
async function derivativeTask(cas: Cas, expr: string, rule: string, roles: Record<string, string>): Promise<Variant | null> {
  const f = norm(expr);
  const task = `Deriver $f(x)=${tex(f)}$.`;
  const fasit = await derivative(cas, f);
  if (!fasit) return null;
  return {
    key: f,
    task,
    fasit,
    actions: [
      { type: "oppgave", id: "o", tekst: task },
      { type: "roller", sett: roles },
      { type: "utregning", id: "r", linjer: [{ uttrykk: rule, rolle: "regel" }, { uttrykk: `f(x)=${f}`, rolle: "gitt" }] },
      { type: "luke", id: "l", i: "r", uttrykk: "f'(x)=□", fasit, svar: true },
    ],
  };
}

const PRODUCT_RULE = "(u*v)'=u'*v+u*v'";
const QUOTIENT_RULE = "(u/v)'=(u'*v-u*v')/v^2";

/** A polynomial factor u for the product rule, one step harder per level. */
function productU(level: Level, rng: Rng): string {
  if (level === 1) return coef(pick(rng, [1, 2, 3]), power(pick(rng, [2, 3, 4])));
  if (level === 2) return `x^2${plus(pick(rng, [-4, -3, -2, -1, 1, 2, 3, 4]))}`;
  return pick(rng, [poly(1, 0, pick(rng, [-3, -2, -1, 1, 2, 3]), 0), poly(1, pick(rng, [-3, -2, -1, 1, 2, 3]), 0)]);
}

function product(id: TemplateId, topic: string, v: (level: Level, rng: Rng) => string): Template {
  return {
    id,
    topic,
    async draw(level, rng, cas) {
      const u = productU(level, rng);
      const vx = v(level, rng);
      // A sum in brackets, a single term as it is: (x²−4)·eˣ, 3x⁴·eˣ.
      const sum = parseExpr(u);
      return derivativeTask(cas, norm(sum.ok && sum.node.t === "add" ? `(${u})*${vx}` : `${u}*${vx}`), PRODUCT_RULE, { u, v: vx });
    },
  };
}

// --- the templates ------------------------------------------------------------------------------------------------

const TEMPLATES: Record<TemplateId, Template> = {
  "produkt-exp": product("produkt-exp", "produktregelen", (level, rng) => (level === 3 ? `e^(${coef(pick(rng, [2, 3, -1]), "x")})` : "e^x")),
  "produkt-ln": product("produkt-ln", "produktregelen", (level, rng) => (level === 3 ? `ln(${pick(rng, [2, 3])}*x)` : "ln(x)")),
  "produkt-trig": product("produkt-trig", "produktregelen", (level, rng) =>
    level === 3 ? `${pick(rng, ["sin", "cos"])}(${pick(rng, [2, 3])}*x)` : `${pick(rng, ["sin", "cos"])}(x)`
  ),

  "kjerne-exp": {
    id: "kjerne-exp",
    topic: "kjerneregelen",
    async draw(level, rng, cas) {
      const inner =
        level === 1
          ? pick(rng, [poly(pick(rng, [2, 3, -1, -2]), 0, 0), poly(pick(rng, [2, 3, 4, 5]), pick(rng, [-3, -1, 1, 2]))])
          : level === 2
            ? poly(1, pick(rng, [-4, -3, -2, -1, 1, 2, 3, 4]), 0)
            : poly(1, 0, pick(rng, [-3, -2, -1, 1, 2, 3]), 0);
      return derivativeTask(cas, `e^(${inner})`, "(e^indre)'=e^indre*indre'", { indre: inner });
    },
  },

  "kjerne-ln": {
    id: "kjerne-ln",
    topic: "kjerneregelen",
    async draw(level, rng, cas) {
      const inner =
        level === 1
          ? poly(1, 0, pick(rng, [1, 2, 3, 4, 5]))
          : level === 2
            ? poly(pick(rng, [2, 3]), 0, pick(rng, [1, 3, 5]))
            : poly(1, 0, 0, pick(rng, [1, 2, 4, 8]));
      return derivativeTask(cas, `ln(${inner})`, "(ln(indre))'=indre'/indre", { indre: inner });
    },
  },

  "kjerne-potens": {
    id: "kjerne-potens",
    topic: "kjerneregelen",
    async draw(level, rng, cas) {
      const n = pick(rng, level === 1 ? [3, 4, 5] : [3, 4]);
      const inner =
        level === 1
          ? poly(pick(rng, [2, 3, 4]), pick(rng, [-3, -1, 1, 2, 5]))
          : level === 2
            ? poly(1, 0, pick(rng, [-3, -1, 1, 2, 4]))
            : poly(1, 0, pick(rng, [-2, -1, 1, 2]), 0);
      return derivativeTask(cas, `(${inner})^${n}`, "(indre^n)'=n*indre^(n-1)*indre'", { indre: inner });
    },
  },

  kvotient: {
    id: "kvotient",
    topic: "kvotientregelen",
    async draw(level, rng, cas) {
      const b = pick(rng, [-3, -2, -1, 1, 2, 3]);
      const [u, v] =
        level === 1
          ? [poly(pick(rng, [1, 2, 3]), pick(rng, [-2, 1, 3])), poly(1, b)]
          : level === 2
            ? ["x^2", poly(1, b)]
            : [pick(rng, ["e^x", "ln(x)"]), power(pick(rng, [2, 3]))];
      // (2x+1)/(x+1) is a task; (2x+2)/(x+1) is the constant 2.
      if ((await run(cas, giac`normal(diff(${casText(`(${u})/(${v})`)},x))`)) === "0") return null;
      return derivativeTask(cas, `(${u})/(${v})`, QUOTIENT_RULE, { u, v });
    },
  },

  "eksp-likning": {
    id: "eksp-likning",
    topic: "eksponentiallikninger (ta ln på begge sider)",
    async draw(level, rng, cas) {
      const k = pick(rng, [2, 3, 4]);
      const m = pick(rng, [2, 3, 5, 6, 7, 10]);
      const a = level === 1 ? 1 : pick(rng, [2, 3, 4]);
      const b = level === 3 ? pick(rng, [1, 2, 3, 4]) : 0;
      // a·e^(kx) + b = a·m + b, so e^(kx) = m and x = ln(m)/k.
      const left = `${coef(a, `e^(${k}*x)`)}${b ? plus(b) : ""}`;
      const equation = `${left}=${a * m + b}`;
      return equationTask(cas, equation, `ln(${m})/${k}`, "ln(e^u)=u", "eksponentiallikningen");
    },
  },

  "log-likning": {
    id: "log-likning",
    topic: "logaritmelikninger (bruk e^ på begge sider)",
    async draw(level, rng, cas) {
      const c = pick(rng, [1, 2, 3]);
      if (level === 1) {
        const k = pick(rng, [2, 3, 4, 5]);
        return equationTask(cas, `ln(${k}*x)=${c}`, `${expE(c)}/${k}`, "e^(ln(u))=u", "logaritmelikningen");
      }
      if (level === 2) {
        const a = pick(rng, [2, 3]);
        const b = pick(rng, [-2, -1, 1, 2]);
        return equationTask(cas, `${a}*ln(x)${plus(b)}=${a * c + b}`, expE(c), "e^(ln(u))=u", "logaritmelikningen");
      }
      const k = pick(rng, [2, 3]);
      const b = pick(rng, [1, 2, 3]);
      return equationTask(cas, `ln(${k}*x${plus(b)})=${c}`, `(${expE(c)}${plus(-b)})/${k}`, "e^(ln(u))=u", "logaritmelikningen");
    },
  },

  "grense-hull": {
    id: "grense-hull",
    topic: "grenseverdier der funksjonen har et hull (faktoriser og forkort)",
    async draw(level, rng, cas) {
      const r = pick(rng, [-3, -2, -1, 1, 2, 3, 4, 5]);
      const s = pick(rng, [-3, -2, -1, 0, 1, 2, 3].filter((x) => x !== r));
      // (x − r) cancels: (x − r)(x + r), (x − r)(x − s), x³ − r³.
      const top = level === 1 ? poly(1, 0, -r * r) : level === 2 ? poly(1, -(r + s), r * s) : poly(1, 0, 0, -(r * r * r));
      const bottom = poly(1, -r);
      const fx = norm(`(${top})/(${bottom})`);
      // Substituting x = r gives 0/0 (a hole, as the task promises), and the limit is an integer.
      const hole = await holeLimit(node(top), node(bottom), node(String(r)), cas);
      if (!hole || !/^-?\d+$/.test(hole.limit)) return null;
      const limit = Number(hole.limit);
      const task = `Finn grenseverdien til $f(x)=${tex(fx)}$ når $x$ går mot $${r}$.`;
      return {
        key: hole.key,
        task,
        fasit: String(limit),
        actions: [
          { type: "oppgave", id: "o", tekst: task },
          { type: "graf", id: "g", x: [r - 3, r + 3], plass: "høyre" },
          { type: "funksjon", id: "f", uttrykk: fx },
          { type: "hull", id: "H", kurve: "f", x: r },
          { type: "utregning", id: "r", linjer: [{ uttrykk: `f(x)=${fx}`, rolle: "gitt" }] },
          { type: "luke", id: "l", i: "r", uttrykk: `limit(f(x),x,${r})=□`, fasit: String(limit), svar: true },
        ],
      };
    },
  },

  tangent: {
    id: "tangent",
    topic: "tangentlikninger (y = f′(a)(x − a) + f(a))",
    async draw(level, rng, cas) {
      const a = pick(rng, level === 1 ? [1, 2, 3, -1] : [-2, -1, 1, 2]);
      const fx =
        level === 1
          ? poly(1, pick(rng, [-4, -2, 2, 4]), pick(rng, [-3, -1, 1, 2]))
          : level === 2
            ? poly(1, 0, pick(rng, [-3, -2, -1, 1, 2]), 0)
            : poly(1, pick(rng, [-3, -2, -1, 1, 2]), 0, pick(rng, [-1, 1, 2]));
      const slope = await integer(cas, giac`subst(diff(${casText(fx)},x),x=${a})`);
      const value = await integer(cas, giac`subst(${casText(fx)},x=${a})`);
      if (slope === null || value === null) return null;
      // y = f′(a)(x − a) + f(a), expanded by the CAS.
      const line = await run(cas, giac`expand(${slope}*(x-(${a}))+(${value}))`);
      const fasit = line === null ? null : readBack(line);
      if (!fasit) return null;
      const task = `Finn likningen for tangenten til $f(x)=${tex(fx)}$ i punktet der $x=${a}$.`;
      return {
        key: `${fx}@${a}`,
        task,
        fasit,
        actions: [
          { type: "oppgave", id: "o", tekst: task },
          { type: "graf", id: "g", x: [a - 3, a + 3], plass: "høyre" },
          { type: "funksjon", id: "f", uttrykk: fx },
          { type: "punkt", id: "P", x: a, på: "f" },
          { type: "utregning", id: "r", linjer: [{ uttrykk: "y=f'(a)*(x-a)+f(a)", rolle: "regel" }, { uttrykk: `f(x)=${fx}`, rolle: "gitt" }] },
          { type: "luke", id: "l", i: "r", uttrykk: "y=□", fasit, svar: true },
        ],
      };
    },
  },

  fortegnslinje: {
    id: "fortegnslinje",
    topic: "fortegnslinja til f′ (der f′ skifter fra + til −, har f et toppunkt)",
    async draw(level, rng, cas) {
      // f′(x) = ±3(x − p)(x − q), p < q; f has its top where f′ goes from + to −.
      const c = pick(rng, [-1, 0, 1, 2]);
      let p: number;
      let q: number;
      if (level === 1) {
        q = pick(rng, [1, 2]);
        p = -q;
      } else {
        const pairs: [number, number][] = [[-1, 3], [1, 3], [-3, 1], [0, 2], [-2, 0], [2, 4]];
        [p, q] = pick(rng, pairs);
      }
      const sign = level === 3 ? -1 : 1;
      // f = sign·(x³ − 3/2(p+q)x² + 3pq·x) + c; p + q is even, so the coefficients are integers.
      const fx = poly(sign, (-sign * 3 * (p + q)) / 2, sign * 3 * p * q, c);
      const dfx = await derivative(cas, fx);
      if (!dfx) return null;
      const askTop = level === 1 || rng(2) === 0;
      // The top: the smaller zero when f′ opens upwards, the larger when it opens downwards.
      const at = askTop === (sign > 0) ? p : q;
      const y = await integer(cas, giac`subst(${casText(fx)},x=${at})`);
      if (y === null) return null;
      const which = askTop ? "toppunktet" : "bunnpunktet";
      const task = `Bruk fortegnslinja til å finne $y$-verdien i ${which} til $f(x)=${tex(fx)}$.`;
      return {
        key: `${fx}:${which}`,
        task,
        fasit: String(y),
        actions: [
          { type: "oppgave", id: "o", tekst: task },
          { type: "utregning", id: "r", linjer: [{ uttrykk: `f(x)=${fx}`, rolle: "gitt" }, { uttrykk: `f'(x)=${dfx}` }] },
          { type: "fortegnslinje", id: "fl", uttrykk: dfx, navn: "f'(x)", plass: "høyre" },
          { type: "luke", id: "l", i: "r", uttrykk: "y=□", fasit: String(y), svar: true },
        ],
      };
    },
  },
};

/** An equation with one real solution, which the CAS must find to be `expected`. */
async function equationTask(cas: Cas, equation: string, expected: string, rule: string, what: string): Promise<Variant | null> {
  const eq = norm(equation);
  const fasit = norm(expected);
  const solutions = await run(cas, giac`solve(${casText(eq)},x)`);
  const list = solutions?.replace(/^list/, "").replace(/^\[|\]$/g, "");
  if (!list || list.includes(",") || !(await equal(cas, list, fasit))) return null;
  const task = `Løs ${what} $${tex(eq)}$.`;
  return {
    key: eq,
    task,
    fasit,
    actions: [
      { type: "oppgave", id: "o", tekst: task },
      { type: "utregning", id: "r", linjer: [{ uttrykk: rule, rolle: "regel" }, { uttrykk: eq, rolle: "gitt" }] },
      { type: "luke", id: "l", i: "r", uttrykk: "x=□", fasit, svar: true },
    ],
  };
}

/**
 * Whether a whole-number answer stands in the task as a number (the 1 in x³ − 3x − 1 when the answer is 1): the
 * board's guard would refuse the task as giving the answer away, so another draw is made at once.
 */
function numberShown(v: Variant): boolean {
  if (!/^-?\d+$/.test(v.fasit)) return false;
  const n = String(Math.abs(Number(v.fasit)));
  const shown: string[] = v.task.match(/\d+/g) ?? [];
  return shown.includes(n);
}

export const templateOf = (id: TemplateId) => TEMPLATES[id];

/** What the tutor reads the template is about. */
export const topicOf = (id: TemplateId) => TEMPLATES[id].topic;

/**
 * A variant of a template at a level that isn't one of `used` (its key): up to `tries` draws. Null when every draw
 * was used or couldn't be made nice.
 */
export async function drawVariant(id: TemplateId, level: Level, used: ReadonlySet<string>, cas: Cas, rng: Rng = randomRng, tries = 8): Promise<Variant | null> {
  const template = TEMPLATES[id];
  const seen = new Set<string>();
  for (let i = 0; i < tries; i++) {
    const variant = await template.draw(level, rng, cas);
    if (!variant || used.has(variant.key) || seen.has(variant.key) || numberShown(variant)) {
      if (variant) seen.add(variant.key);
      continue;
    }
    return variant;
  }
  return null;
}
