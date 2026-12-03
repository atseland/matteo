/**
 * Candidate errors for a line of the student's work that doesn't hold: the typical errors (misconception nodes in the
 * ontology, ontology/r1/nodes.yaml) whose wrong result is exactly what the student wrote. Each known misconception
 * has a recipe here that builds the wrong result from the line before (a derivative taken the wrong way, a logarithm
 * split the wrong way); the CAS decides whether the student's line equals it. A hit is a hint for the tutor, never
 * something the student is told is «feil».
 *
 * The names and summaries come from the knowledge graph (kg_nodes); the recipes are code, keyed by the node's id.
 */
import { query } from "@/lib/db";
import type { Cas } from "../cas";
import { checkAnswer, checkStep, definitions } from "../check";
import { VARIABLE, freeNames, mapChildren, parseExpr, parseLine, toGiac, type CasNode } from "../expr";
import type { Role } from "../roles";

export type CandidateError = {
  /** The misconception's node id. */
  id: string;
  label: string;
  /** What the wrong rule gives, in Giac, when it explains a derivative («u'*v'»): what the tutor can point at. */
  matches?: string;
};

/** A misconception as the knowledge graph has it, by id. */
export type MisconceptionLookup = (ids: readonly string[]) => Promise<Map<string, { label: string; summary: string | null }>>;

/** The misconceptions as the knowledge graph (rebuilt from the ontology by kg:load) has them. Not user data. */
export const kgMisconceptions: MisconceptionLookup = async (ids) => {
  if (!ids.length) return new Map();
  const rows = await query<{ id: string; label: string; summary: string | null }>(
    `SELECT id, label, summary FROM kg_nodes WHERE id = ANY($1) AND kind = 'misconception'`,
    [ids]
  );
  return new Map(rows.map((r) => [r.id, { label: r.label, summary: r.summary }]));
};

/** A wrong result a misconception gives: the node's id, and the wrong value as Giac (with primes the CAS resolves). */
type Recipe = { id: string; wrong: string; shown: string };

const isConstant = (n: CasNode) => !freeNames(n).has(VARIABLE);
const isX = (n: CasNode) => n.t === "sym" && n.name === VARIABLE && n.primes === 0;
const isE = (n: CasNode) => n.t === "sym" && n.name === "e" && n.primes === 0;
const g = (n: CasNode) => `(${toGiac(n)})`;
const d = (n: CasNode) => `(${toGiac(n)})'`;

/** What the derivative of `f` is when one of the typical errors is made, outermost structure first. */
function derivativeRecipes(f: CasNode, factor = ""): Recipe[] {
  const scaled = (r: Recipe): Recipe => (factor ? { ...r, wrong: `${factor}*(${r.wrong})` } : r);
  if (f.t === "neg") return derivativeRecipes(f.x, factor ? `-${factor}` : "(-1)");
  if (f.t === "mul") {
    const constants = f.factors.filter(isConstant);
    const rest = f.factors.filter((x) => !isConstant(x));
    const c = [factor, ...constants.map(g)].filter(Boolean).join("*");
    if (rest.length === 1) return derivativeRecipes(rest[0], c);
    if (rest.length >= 2) {
      const u = rest[0];
      const v: CasNode = rest.length === 2 ? rest[1] : { t: "mul", factors: rest.slice(1) };
      const wrap = (r: Recipe): Recipe => (c ? { ...r, wrong: `${c}*(${r.wrong})` } : r);
      return [
        { id: "product-rule-as-product", wrong: `${d(u)}*${d(v)}`, shown: "u'*v'" },
        { id: "product-rule-one-term", wrong: `${d(u)}*${g(v)}`, shown: "u'*v" },
        { id: "product-rule-one-term", wrong: `${g(u)}*${d(v)}`, shown: "u*v'" },
      ].map(wrap);
    }
    return [];
  }
  const out: Recipe[] = [];
  if (f.t === "div" && !isConstant(f.d) && !isConstant(f.n)) {
    out.push({ id: "quotient-rule-order", wrong: `(${g(f.n)}*${d(f.d)}-${d(f.n)}*${g(f.d)})/${g(f.d)}^2`, shown: "(u*v'-u'*v)/v^2" });
  }
  // The outer function's derivative at the inner one, without the inner derivative.
  if (f.t === "pow" && isE(f.b)) {
    if (!isX(f.e)) out.push({ id: "chain-rule-missing-inner", wrong: `e^${g(f.e)}`, shown: "e^u" });
    out.push({ id: "exp-derivative-as-power", wrong: `${g(f.e)}*e^(${toGiac(f.e)}-1)`, shown: "u*e^(u-1)" });
  } else if (f.t === "pow" && isConstant(f.e) && !isConstant(f.b) && !isX(f.b)) {
    // An integer power keeps its exponent a number (n − 1 written out), so the CAS sees the same domain.
    const n = f.e.t === "num" && /^\d+$/.test(f.e.text) ? Number(f.e.text) : null;
    const lower = n !== null ? String(n - 1) : `(${toGiac(f.e)}-1)`;
    out.push({ id: "chain-rule-missing-inner", wrong: `${g(f.e)}*${g(f.b)}^${lower}`, shown: "n*u^(n-1)" });
  } else if (f.t === "call" && f.primes === 0 && f.args.length === 1 && !isX(f.args[0]) && !isConstant(f.args[0])) {
    const h = g(f.args[0]);
    const outer: Record<string, string> = { exp: `exp${h}`, ln: `1/${h}`, sqrt: `1/(2*sqrt${h})`, sin: `cos${h}`, cos: `-sin${h}` };
    if (outer[f.name]) out.push({ id: "chain-rule-missing-inner", wrong: outer[f.name], shown: "ytre'(u)" });
    if (f.name === "exp") out.push({ id: "exp-derivative-as-power", wrong: `${h}*exp(${toGiac(f.args[0])}-1)`, shown: "u*e^(u-1)" });
  } else if (f.t === "call" && f.name === "exp" && f.args.length === 1 && isX(f.args[0])) {
    out.push({ id: "exp-derivative-as-power", wrong: "x*e^(x-1)", shown: "x*e^(x-1)" });
  }
  return out.map(scaled);
}

/** A rewrite one misconception makes in a line: applied everywhere it fits. */
type Rewrite = { id: string; apply: (n: CasNode) => CasNode | null };

const ln = (x: CasNode): CasNode => ({ t: "call", name: "ln", primes: 0, args: [x] });

const REWRITES: Rewrite[] = [
  {
    // ln(a + b) = ln a + ln b
    id: "log-of-sum",
    apply: (n) =>
      n.t === "call" && n.name === "ln" && n.args.length === 1 && n.args[0].t === "add" && n.args[0].terms.every((t) => !t.minus)
        ? { t: "add", terms: n.args[0].terms.map((t) => ({ minus: false, x: ln(t.x) })) }
        : null,
  },
  {
    // (ln a)^n = n ln a
    id: "power-of-log",
    apply: (n) =>
      n.t === "pow" && n.b.t === "call" && n.b.name === "ln" && isConstant(n.e) ? { t: "mul", factors: [n.e, n.b] } : null,
  },
  {
    // √(a²) = a
    id: "root-of-square",
    apply: (n) =>
      n.t === "call" && n.name === "sqrt" && n.args.length === 1 && n.args[0].t === "pow" && n.args[0].e.t === "num" && n.args[0].e.text === "2"
        ? n.args[0].b
        : null,
  },
];

function rewriteAll(n: CasNode, rw: Rewrite): { node: CasNode; hit: boolean } {
  let hit = false;
  const go = (x: CasNode): CasNode => {
    const done = rw.apply(x);
    if (done) {
      hit = true;
      return done;
    }
    return mapChildren(x, go);
  };
  const node = go(n);
  return { node, hit };
}

/** The function a derivative line is about: f'(x) = … with f defined earlier, or (E)' = …; and the student's value. */
function derivativeClaim(line: CasNode, defs: ReadonlyMap<string, CasNode>): { f: CasNode; value: CasNode } | null {
  if (line.t !== "rel" || line.xs.length < 2 || !line.ops.every((op) => op === "=" || op === "==")) return null;
  const lhs = line.xs[0];
  const value = line.xs[line.xs.length - 1];
  if (lhs.t === "call" && lhs.primes === 1 && lhs.args.length === 1 && isX(lhs.args[0]) && defs.has(lhs.name)) return { f: defs.get(lhs.name)!, value };
  if (lhs.t === "prime" && lhs.n === 1) return { f: lhs.x, value };
  return null;
}

/**
 * The misconceptions that explain a line that doesn't hold, checked with the CAS: `earlier` are the readable lines
 * before it (the last is the line it was checked against). Unknown nodes (not in the knowledge graph) are left out.
 */
export async function candidateErrors(
  earlier: readonly string[],
  line: string,
  cas: Cas,
  { roles = [], lookup }: { roles?: readonly Role[]; lookup: MisconceptionLookup }
): Promise<CandidateError[]> {
  const names = new Set(roles.map((r) => r.family));
  const defs = definitions(earlier, names);
  const parsed = parseLine(line, { names });
  if (!parsed.ok) return [];
  const hits: { id: string; shown?: string }[] = [];

  const claim = parsed.line.lead ? null : derivativeClaim(parsed.line.node, defs);
  if (claim) {
    const value = toGiac(claim.value);
    const recipes = derivativeRecipes(claim.f).filter((r) => parseExpr(r.wrong, { names }).ok);
    const results = await Promise.all(recipes.map((r) => checkAnswer(value, r.wrong, cas, { defs, names, roles })));
    recipes.forEach((r, i) => {
      if (results[i].status === "ok") hits.push({ id: r.id, shown: r.shown });
    });
  } else if (earlier.length) {
    const prev = parseLine(earlier.at(-1)!, { names });
    if (prev.ok) {
      const before = prev.line.node;
      const tries = REWRITES.map((rw) => ({ rw, ...rewriteAll(before, rw) })).filter((t) => t.hit);
      const results = await Promise.all(
        tries.map((t) => checkStep(toGiac(t.node), line, cas, { defs: definitions(earlier.slice(0, -1), names), names, roles }))
      );
      tries.forEach((t, i) => {
        if (results[i].status === "ok") hits.push({ id: t.rw.id });
      });
    }
  }

  const ids = [...new Set(hits.map((h) => h.id))];
  const known = await lookup(ids);
  return ids.flatMap((id) => {
    const node = known.get(id);
    if (!node) return [];
    const shown = [...new Set(hits.filter((h) => h.id === id && h.shown).map((h) => h.shown!))];
    return [{ id, label: node.label, ...(shown.length ? { matches: `${shown.join(" eller ")} gir nøyaktig elevens linje` } : {}) }];
  });
}
