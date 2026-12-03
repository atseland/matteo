/**
 * Colour roles: the tutor binds names to expressions (`{"u":"x^2","v":"e^x"}`), and code colours every term on the
 * board that matches one. Families get slots 1–4 in the order they arrive; a name with ′ is the derivative of the name
 * without it, shares its family's slot (`1d`), and is checked with the CAS. Code adds the derivative roles the tutor
 * left out. Only slots 1 and 2 are told apart by colour alone; 3 and 4 also carry a sign (see palette.ts).
 *
 * A role's expression may hold letters that stand for any subexpression (u in ytre = e^u); a role's name can also be
 * used as a function (ytre(indre(x))) or a letter (u′·v), and is coloured as the role.
 */
import { parseCas } from "@/lib/math/cas-latex";
import { GAP_NAME, VARIABLE, CONSTANTS, freeNames, keyOf, parseExpr, children, toCas, toGiac, type CasNode } from "./expr";
import { giac, type Cas, type CasText } from "./cas";

/** Every role slot a term can carry in data-r. Kept in step with ROLE_SLOT in src/lib/math/katex.ts (a test checks). */
export const ROLE_SLOTS = ["1", "2", "3", "4", "1d", "2d", "3d", "4d", "fokus", "operasjon", "hjelp", "luke"] as const;
export type RoleSlot = (typeof ROLE_SLOTS)[number];
export type FamilySlot = 1 | 2 | 3 | 4;

/** At most four role families on the board; only the first two are told apart by colour alone. */
export const MAX_ROLE_FAMILIES = 4;

export type Role = {
  /** As the tutor wrote it, with ′ as an apostrophe: u, u', ytre, indre'. */
  name: string;
  /** The family: u for u and u′. */
  family: string;
  derived: boolean;
  /** The expression as Giac text. */
  expr: string;
  node: CasNode;
  slot: FamilySlot;
  /** Letters in the expression that stand for any subexpression (u in ytre = e^u). */
  wildcards: ReadonlySet<string>;
  /** Whether code added the role (a derivative the tutor left out). */
  added: boolean;
};

const NAME = /^[A-Za-zæøåÆØÅ]{1,12}'?$/;

const slotOf = (role: Pick<Role, "slot" | "derived">): RoleSlot => `${role.slot}${role.derived ? "d" : ""}` as RoleSlot;

/** Reads the tutor's roles, in order. Problems (Norwegian, for the correction round) name each refused role. */
export function parseRoles(sett: Readonly<Record<string, string>>): { roles: Role[]; problems: string[] } {
  const roles: Role[] = [];
  const problems: string[] = [];
  const slots = new Map<string, FamilySlot>();
  const entries = Object.entries(sett).map(([raw, expr]) => [raw.replace(/[′’]/g, "'").trim(), raw, expr] as const);
  const families = new Set(entries.map(([name]) => name.replace(/'$/, "")));
  for (const [name, raw, expr] of entries) {
    if (!NAME.test(name)) {
      problems.push(`rollenavnet «${raw}» er ikke lov (bokstaver, og ′ for den deriverte)`);
      continue;
    }
    if (name === VARIABLE || CONSTANTS.has(name)) {
      problems.push(`«${name}» kan ikke være et rollenavn`);
      continue;
    }
    const family = name.replace(/'$/, "");
    const parsed = parseExpr(expr, { names: families });
    if (!parsed.ok) {
      problems.push(`rollen ${name}: ${parsed.message}`);
      continue;
    }
    if (!slots.has(family)) {
      if (slots.size >= MAX_ROLE_FAMILIES) {
        problems.push(`høyst ${MAX_ROLE_FAMILIES} roller (${name} ble ikke med)`);
        continue;
      }
      slots.set(family, (slots.size + 1) as FamilySlot);
    }
    const wildcards = new Set([...freeNames(parsed.node)].filter((s) => s !== VARIABLE && !families.has(s)));
    roles.push({ name, family, derived: name !== family, expr: toGiac(parsed.node), node: parsed.node, slot: slots.get(family)!, wildcards, added: false });
  }
  return { roles, problems };
}

/**
 * The roles checked and completed with the CAS: a derivative role the CAS says is wrong is dropped («u′ er 2*x, ikke
 * x»), and the derivative of each family without one is added, so the board can colour u′ although the tutor only
 * named u. Families with wildcards (ytre = e^u) are neither checked nor completed.
 */
export async function completeRoles(roles: readonly Role[], cas: Cas): Promise<{ roles: Role[]; problems: string[] }> {
  const out: Role[] = [];
  const problems: string[] = [];
  /** The family's derivative from the CAS, as a tree; every text sent goes through toCas (the CAS boundary). */
  const derivative = async (base: Role): Promise<{ node: CasNode; text: CasText } | null> => {
    const text = toCas(base.node);
    if (base.wildcards.size || !text.ok || !freeNames(base.node).has(VARIABLE)) return null;
    const res = await cas(giac`simplify(diff(${text.text},${VARIABLE as CasText}))`);
    const node = res.ok ? parseCas(res.output.trim()) : null;
    const back = node ? toCas(node) : null;
    return node && back?.ok ? { node, text: back.text } : null;
  };
  for (const role of roles) {
    if (!role.derived) {
      out.push(role);
      continue;
    }
    const base = roles.find((r) => r.name === role.family);
    // A family with letters for any subexpression (ytre = e^u) has no derivative to check against.
    if (!base || base.wildcards.size) {
      out.push(role);
      continue;
    }
    const right = await derivative(base);
    const given = toCas(role.node);
    if (!right || !given.ok) {
      problems.push(`${role.name} = ${role.expr} kan ikke sjekkes${given.ok ? "" : ` (${given.message})`}`);
      continue;
    }
    const diff = await cas(giac`simplify(${right.text}-(${given.text}))`);
    if (!diff.ok || diff.output.trim() !== "0") {
      problems.push(`${role.name} er ${toGiac(right.node)}, ikke ${role.expr}`);
      continue;
    }
    out.push(role);
  }
  for (const base of roles.filter((r) => !r.derived)) {
    if (out.some((r) => r.family === base.family && r.derived)) continue;
    const right = await derivative(base);
    // A constant derivative (u = 3x gives u′ = 3) would colour every 3 on the board.
    if (!right || right.node.t === "num" || !freeNames(right.node).size) continue;
    out.push({ ...base, name: `${base.name}'`, derived: true, expr: toGiac(right.node), node: right.node, wildcards: new Set(), added: true });
  }
  return { roles: out, problems };
}

/** Role expressions that can stand as a stretch of a longer product or sum: the board makes those stretches terms. */
export function runTargets(roles: readonly Role[]): CasNode[] {
  return roles.filter((r) => r.wildcards.size === 0).map((r) => r.node);
}

/** The role a wildcard letter is coloured as: in ytre = e^u, the u stands for the inner function. */
function wildcardAlias(roles: readonly Role[]): Map<string, string> {
  const alias = new Map<string, string>();
  const inner = roles.find((r) => (r.family === "indre" || r.family === "kjerne") && !r.derived);
  if (!inner) return alias;
  for (const r of roles) for (const w of r.wildcards) if (!roles.some((o) => o.family === w)) alias.set(w, inner.family);
  return alias;
}

function exp(n: CasNode): CasNode {
  return n.t === "call" && n.name === "exp" && n.primes === 0 && n.args.length === 1 ? { t: "pow", b: { t: "sym", name: "e", primes: 0 }, e: n.args[0] } : n;
}

/** Whether a role's expression, with its wildcards, matches a node. */
function matches(pattern: CasNode, node: CasNode, wildcards: ReadonlySet<string>): boolean {
  if (pattern.t === "sym" && pattern.primes === 0 && wildcards.has(pattern.name)) return node.t !== "rel" && node.t !== "logic";
  if (wildcards.size === 0) return keyOf(pattern) === keyOf(node);
  const a = exp(pattern);
  const b = exp(node);
  if (a.t !== b.t) return false;
  if (a.t === "num" || a.t === "sym") return keyOf(a) === keyOf(b);
  if (a.t === "add" && b.t === "add" && (a.terms.length !== b.terms.length || a.terms.some((t, i) => t.minus !== b.terms[i].minus))) return false;
  if (a.t === "call" && b.t === "call" && (a.name !== b.name || a.primes !== b.primes)) return false;
  if (a.t === "rel" && b.t === "rel" && a.ops.join() !== b.ops.join()) return false;
  if (a.t === "prime" && b.t === "prime" && a.n !== b.n) return false;
  const ca = children(a);
  const cb = children(b);
  if (ca.length !== cb.length) return false;
  return ca.every((c, i) => c.seg === cb[i].seg && matches(c.node, cb[i].node, wildcards));
}

export type RoleHit = { names: string[]; slot?: RoleSlot };

/**
 * The roles a node takes: by name (u, v′, ytre(…), a wildcard letter as its alias) or by matching a role's
 * expression. One family gives its slot (eˣ is both v and v′: v's colour, without the derivative's mark); more than one
 * family gives no colour, and the tutor can set it with a mark.
 */
export function rolesFor(n: CasNode, roles: readonly Role[]): RoleHit {
  if (n.t === "num" || (n.t === "sym" && (n.name === VARIABLE || n.name === GAP_NAME)) || !roles.length) return { names: [] };
  // By name: u, v′, ytre(…), ytre′(…), or a wildcard letter as the role it stands for. A family's derivative is
  // coloured as such even when the tutor bound no expression to it (ytre′).
  if ((n.t === "sym" || n.t === "call") && n.primes <= 1) {
    const family = wildcardAlias(roles).get(n.name) ?? n.name;
    const base = roles.find((r) => r.family === family);
    if (base) return { names: [`${family}${n.primes ? "'" : ""}`], slot: slotOf({ slot: base.slot, derived: n.primes === 1 }) };
  }
  const hits = roles.filter((r) => matches(r.node, n, r.wildcards));
  if (!hits.length) return { names: [] };
  const families = new Set(hits.map((r) => r.family));
  if (families.size > 1) return { names: hits.map((r) => r.name) };
  const derived = hits.every((r) => r.derived);
  return { names: hits.map((r) => r.name), slot: slotOf({ slot: hits[0].slot, derived }) };
}

/** A role name as LaTeX: u′, or a word upright (\text{indre}′). */
export function roleNameLatex(name: string): string {
  const base = name.replace(/'$/, "");
  const tick = name.endsWith("'") ? "'" : "";
  return /^[A-Za-z]$/.test(base) ? `${base}${tick}` : `\\text{${base}}${tick}`;
}

/** The roles' slot by name, for the legend under the board («u = x²  v = eˣ  u′ = 2x») and for the chat. */
export function roleSlot(role: Pick<Role, "slot" | "derived">): RoleSlot {
  return slotOf(role);
}

/**
 * The slot a piece of maths in a chat sentence takes: a role's name ($u'$) or a role's expression ($2x$, written in
 * Giac or as simple LaTeX). Null when it names no role, or more than one family.
 */
export function slotForMath(math: string, roles: readonly Role[]): RoleSlot | null {
  const giac = math
    .replace(/\\cdot|\\times/g, "*")
    .replace(/\\left|\\right/g, "")
    .replace(/[′’]/g, "'")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\\text\(([^)]*)\)/g, "$1")
    .trim();
  const parsed = parseExpr(giac, { names: new Set(roles.map((r) => r.family)) });
  if (!parsed.ok) return null;
  return rolesFor(parsed.node, roles).slot ?? null;
}
