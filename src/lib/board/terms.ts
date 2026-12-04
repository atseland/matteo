/**
 * The term model: a board line is a Giac expression, and every node a student can mean (a term of a sum, a factor, a
 * numerator, an exponent, an argument, a side) gets a stable path, roles, Norwegian speech, and its own
 * \htmlData{t=<path>,r=<role slot>} wrapper in the LaTeX code prints. The model never writes paths or LaTeX; marks
 * name a term by quoting it (`del`), which is looked up here as a subtree.
 *
 * Paths: the line id (`e.2`), then one segment per step down: v/h (left/right side; s1, s2 … in a chain a=b=c), t2
 * (term 2 of a sum), f1 (factor 1 of a product), n/d (numerator/denominator), b/e (base/exponent), a1 (argument 1), o
 * (what a minus or a factorial applies to), i (what a prime differentiates), k1 (item 1 of a vector), l1 (part 1 of
 * «… or …»). A path depends only on the line as written: `e.2.h.f2` stays the same however the line is marked.
 *
 * Runs: products and sums are flat in the parser, so the «2x» of 2x·eˣ is not a node of its own. A stretch of a
 * longer product or sum that a role or a `del` names becomes a run: one more node, with a range segment
 * (`e.2.h.f1-2`), over children that keep their nodes and paths (`e.2.h.f1`, `e.2.h.f2`). It is printed exactly as
 * before, and no existing path ever moves.
 */
import { printDecorated } from "@/lib/math/cas-latex";
import { TERM_PATH } from "@/lib/math/katex";
import { GAP_NAME, children, factorKeys, keyOf, mapChildren, parseExpr, parseLine, signedTerms, toGiac, type CasNode } from "./expr";
import { rolesFor, runTargets, type Role, type RoleSlot } from "./roles";
import { speak } from "./speech";

/** One addressed node: what the pointer, the keyboard tree, the marks and the server look up. */
export type Term = {
  path: string;
  parent: string | null;
  children: string[];
  /** The node as Giac text, as the model would quote it in `del`. */
  giac: string;
  /** Norwegian speech for the screen reader and the pointer chip, or null when it can't be read (say «uttrykket»). */
  speech: string | null;
  /** The role names that matched; more than one family means no colour. */
  roles: string[];
  slot?: RoleSlot;
  /** The gap the student fills. */
  gap?: true;
};

export type AddressOptions = {
  /** The roles bound on the board (completeRoles). */
  roles?: readonly Role[];
  /** Expressions marks point at in this line: a stretch of a product or sum they name becomes a run. */
  dels?: readonly string[];
  /** Whether the line may hold the gap □. */
  gap?: boolean;
};

export type AddressedLine = {
  /** The line id, which is the root path: `e.2`. */
  id: string;
  source: string;
  /** The sign a continuation line starts with («= 2*x»), or null. */
  lead: string | null;
  /** The tree, with runs. */
  node: CasNode;
  /**
   * The LaTeX in two parts, so a field can align its lines on the first sign: `lhs` (null for a continuation or a line
   * without a relation) and `rest`, which starts with the sign for a relation. The line itself is not wrapped: its
   * element carries data-t = id.
   */
  align: { lhs: string | null; rest: string };
  /** The whole line's LaTeX. */
  latex: string;
  /** Every addressed node in reading order, the line's root first. */
  terms: Term[];
  options: AddressOptions;
};

export const REL_TEX: Record<string, string> = { "=": "=", "==": "=", "!=": "\\neq", "<": "<", "<=": "\\le", ">": ">", ">=": "\\ge" };

/** The empty box for a gap, drawn in the gap's slot colour (the student's answer takes its place as they type). */
export const GAP_TEX = "\\boxed{\\hphantom{xxxx}}";

/** A board line's id: the field id and the line's number from 1, as the model addresses it (`e.2`). */
export function lineId(field: string, n: number): string {
  return `${field.toLowerCase()}.${n}`;
}

/**
 * Makes runs of the stretches `wanted` names in longer products and sums. A stretch already taken by an earlier run is
 * left alone (the later one is then not found, and the model gets the candidates).
 */
export function groupRuns(n: CasNode, wanted: readonly CasNode[]): CasNode {
  const inner = mapChildren(n, (c) => groupRuns(c, wanted));
  if (inner.t === "mul" && !inner.run && inner.factors.length >= 3) {
    const keys = inner.factors.map(keyOf);
    const ranges = stretches(keys, wanted.filter((w) => w.t === "mul").map(factorKeys));
    if (!ranges.length) return inner;
    const factors: CasNode[] = [];
    for (let i = 0; i < inner.factors.length; ) {
      const r = ranges.find(([a]) => a === i);
      if (r) {
        factors.push({ t: "mul", factors: inner.factors.slice(r[0], r[1]), run: true });
        i = r[1];
      } else factors.push(inner.factors[i++]);
    }
    return { ...inner, factors };
  }
  if (inner.t === "add" && !inner.run && inner.terms.length >= 3) {
    const signed = inner.terms.map((t) => (t.x.t === "neg" ? `${!t.minus ? "-" : "+"}${keyOf(t.x.x)}` : `${t.minus ? "-" : "+"}${keyOf(t.x)}`));
    const want = wanted.filter((w) => w.t === "add").map((w) => signedTerms(w).map((t) => `${t.minus ? "-" : "+"}${t.key}`));
    const ranges = stretches(signed, want);
    if (!ranges.length) return inner;
    const terms: { minus: boolean; x: CasNode }[] = [];
    for (let i = 0; i < inner.terms.length; ) {
      const r = ranges.find(([a]) => a === i);
      if (r) {
        // The run keeps its terms as they are, signs included (a − b + c with the run «−b + c»), so every term keeps
        // its node and its path; the run is one more node over them.
        terms.push({ minus: false, x: { t: "add", terms: inner.terms.slice(r[0], r[1]), run: true } });
        i = r[1];
      } else terms.push(inner.terms[i++]);
    }
    return { ...inner, terms };
  }
  return inner;
}

/** Non-overlapping [start, end) ranges where a wanted key list stands as a proper stretch of `keys`. */
function stretches(keys: string[], wanted: string[][]): [number, number][] {
  const taken: [number, number][] = [];
  for (const w of wanted) {
    if (w.length < 2 || w.length >= keys.length) continue;
    for (let i = 0; i + w.length <= keys.length; i++) {
      if (!w.every((k, j) => keys[i + j] === k)) continue;
      const range: [number, number] = [i, i + w.length];
      if (!taken.some(([a, b]) => range[0] < b && a < range[1])) taken.push(range);
      break;
    }
  }
  return taken;
}

/**
 * Addresses one line: parses it, makes the runs its roles and dels name, gives every node a path, binds roles, and
 * prints LaTeX with \htmlData round each addressed node. The message (Norwegian) says why a line can't be read.
 */
export function addressLine(id: string, source: string, options: AddressOptions = {}): { ok: true; line: AddressedLine } | { ok: false; message: string } {
  const roles = options.roles ?? [];
  const names = new Set(roles.map((r) => r.family));
  const parsed = parseLine(source, { names, gap: options.gap });
  if (!parsed.ok) return parsed;
  const dels = (options.dels ?? []).flatMap((d) => {
    const p = parseExpr(d, { names, gap: options.gap });
    return p.ok ? [p.node] : [];
  });
  const node = groupRuns(parsed.line.node, [...runTargets(roles), ...dels]);
  const roleNames = names;

  const paths = new Map<CasNode, string>();
  const terms: Term[] = [];
  const visit = (n: CasNode, path: string, parent: string | null): Term | null => {
    if (!TERM_PATH.test(path)) return null;
    paths.set(n, path);
    const hit = rolesFor(n, roles);
    const term: Term = { path, parent, children: [], giac: toGiac(n), speech: speak(n, roleNames), roles: hit.names, slot: hit.slot };
    if (n.t === "sym" && n.name === GAP_NAME) {
      term.gap = true;
      term.slot = "luke";
      term.speech = "luke";
    }
    terms.push(term);
    const add = (child: Term | null) => child && term.children.push(child.path);
    if ((n.t === "mul" || n.t === "add") && !n.run) {
      // Positions count the original factors or terms, so a run never moves the paths after it.
      const letter = n.t === "mul" ? "f" : "t";
      const items = n.t === "mul" ? n.factors : n.terms.map((t) => t.x);
      let k = 1;
      for (const item of items) {
        const run = item.t === "mul" || item.t === "add" ? item.run && item : undefined;
        if (run) {
          const inner = run.t === "mul" ? run.factors : run.terms.map((t) => t.x);
          const runTerm = visit(run, `${path}.${letter}${k}-${k + inner.length - 1}`, path);
          // The run's children keep the parent's numbering, under the run, or under the parent when the run's own
          // path is too long to address (its children's paths are shorter, and must not be lost).
          const owner = runTerm ?? term;
          if (runTerm) runTerm.children = [];
          inner.forEach((c, j) => {
            const child = visit(c, `${path}.${letter}${k + j}`, owner.path);
            if (child) owner.children.push(child.path);
          });
          if (runTerm) add(runTerm);
          k += inner.length;
        } else {
          add(visit(item, `${path}.${letter}${k}`, path));
          k++;
        }
      }
    } else if (!((n.t === "mul" || n.t === "add") && n.run)) {
      for (const c of children(n)) add(visit(c.node, `${path}.${c.seg}`, path));
    }
    return term;
  };
  const root = visit(node, id, null);
  if (!root) return { ok: false, message: `linje-id «${id}» er ikke gyldig` };

  const bySlot = new Map(terms.map((t) => [t.path, t.slot]));
  const printed = new Set<string>([id]);
  const wrap = (n: CasNode, latex: string) => {
    const path = paths.get(n);
    if (!path || path === id) return latex;
    printed.add(path);
    const slot = bySlot.get(path);
    const body = n.t === "sym" && n.name === GAP_NAME ? GAP_TEX : latex;
    return `\\htmlData{t=${path}${slot ? `,r=${slot}` : ""}}{${body}}`;
  };
  const print = (n: CasNode) => printDecorated(n, wrap);

  let align: AddressedLine["align"] | null = null;
  const lead = parsed.line.lead;
  if (node.t === "rel") {
    const sides = node.xs.map(print);
    if (sides.every((s): s is string => s !== null)) {
      const rest = sides
        .slice(1)
        .map((s, i) => `${REL_TEX[node.ops[i]] ?? "="} ${s}`)
        .join(" ");
      align = lead ? { lhs: null, rest: `${REL_TEX[lead]} ${sides[0]} ${rest}` } : { lhs: sides[0], rest };
    }
  } else {
    const all = print(node);
    if (all !== null) align = { lhs: null, rest: lead ? `${REL_TEX[lead]} ${all}` : all };
  }
  if (!align) return { ok: false, message: `«${source.trim()}» kan ikke settes som matematikk på tavla` };

  // A node the printer writes in a notation of its own (sin²(x)) has no element; its children hang on the nearest
  // ancestor that has one.
  const kept = terms.filter((t) => printed.has(t.path));
  const keptPaths = new Set(kept.map((t) => t.path));
  const parentOf = new Map(terms.map((t) => [t.path, t.parent]));
  const nearest = (p: string | null): string | null => (p === null || keptPaths.has(p) ? p : nearest(parentOf.get(p) ?? null));
  for (const t of kept) t.parent = nearest(t.parent);
  for (const t of kept) t.children = kept.filter((c) => c.parent === t.path).map((c) => c.path);

  const latex = align.lhs === null ? align.rest : `${align.lhs} ${align.rest}`;
  return { ok: true, line: { id, source, lead, node, align, latex, terms: kept, options } };
}

export type DelResult =
  | { ok: true; path: string; line: AddressedLine }
  | { ok: false; message: string; candidates: string[] };

/**
 * Finds the term a mark's `del` names in a line. The del must stand in the line as written (G15, quoting): a stretch of
 * a product or sum is made a run if it isn't one yet, and the returned line is then re-addressed with it (keep it, and
 * its options, for the next lookup). A miss lists the terms the model may quote instead.
 */
export function findDel(line: AddressedLine, del: string): DelResult {
  const names = new Set((line.options.roles ?? []).map((r) => r.family));
  const want = parseExpr(del, { names, gap: line.options.gap });
  if (want.ok) {
    const key = keyOf(want.node);
    let current = line;
    let hit = current.terms.find((t) => keyOf(nodeAt(current, t.path)!) === key);
    if (!hit && (want.node.t === "mul" || want.node.t === "add")) {
      const again = addressLine(line.id, line.source, { ...line.options, dels: [...(line.options.dels ?? []), del] });
      if (again.ok) {
        current = again.line;
        hit = current.terms.find((t) => keyOf(nodeAt(current, t.path)!) === key);
      }
    }
    if (hit) return { ok: true, path: hit.path, line: current };
  }
  const candidates = [...new Set(line.terms.filter((t) => t.parent !== null && !t.gap).map((t) => t.giac))].slice(0, 16);
  const why = want.ok ? `«${del}» står ikke i ${line.id}` : want.message;
  return { ok: false, message: `${why}. Deluttrykkene er: ${candidates.join(", ")}`, candidates };
}

/** The node at a path of an addressed line, or null. */
export function nodeAt(line: AddressedLine, path: string): CasNode | null {
  if (path === line.id) return line.node;
  const found = { node: null as CasNode | null };
  const search = (n: CasNode, p: string) => {
    if (found.node) return;
    if (p === path) {
      found.node = n;
      return;
    }
    if (!path.startsWith(`${p}.`)) return;
    if ((n.t === "mul" || n.t === "add") && !n.run) {
      const letter = n.t === "mul" ? "f" : "t";
      const items = n.t === "mul" ? n.factors : n.terms.map((t) => t.x);
      let k = 1;
      for (const item of items) {
        if ((item.t === "mul" || item.t === "add") && item.run) {
          const inner = item.t === "mul" ? item.factors : item.terms.map((t) => t.x);
          search(item, `${p}.${letter}${k}-${k + inner.length - 1}`);
          inner.forEach((c, j) => search(c, `${p}.${letter}${k + j}`));
          k += inner.length;
        } else search(item, `${p}.${letter}${k++}`);
      }
    } else for (const c of children(n)) search(c.node, `${p}.${c.seg}`);
  };
  search(line.node, line.id);
  return found.node;
}

/**
 * The LaTeX without the board's \htmlData wrappers: what a guard reads (forbidden commands, numbers that give away an
 * answer), so the addressing can't hide anything from it. Only wrappers with the board's own attributes are taken
 * off; anything else is left for the guard to see.
 */
export function plainLatex(latex: string): string {
  let out = "";
  let depth = 0;
  const bodies: number[] = [];
  let i = 0;
  while (i < latex.length) {
    const head = /^\\htmlData\{([^{}]*)\}\{/.exec(latex.slice(i));
    if (head && head[1].split(",").every((kv) => /^(t=[a-z0-9.-]{1,64}|r=[a-z0-9]{1,12})$/.test(kv))) {
      i += head[0].length;
      bodies.push(depth);
      depth++;
      continue;
    }
    const c = latex[i++];
    if (c === "\\" && i < latex.length) {
      out += c + latex[i++];
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (bodies.at(-1) === depth) {
        bodies.pop();
        continue;
      }
    }
    out += c;
  }
  return out;
}
