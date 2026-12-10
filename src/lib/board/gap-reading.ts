/**
 * The ways an answer to a gap («luke») can be read, the same on the student's page (to fill the box as they type) and
 * on the server (where the CAS decides). A student may write only what is missing (the fragment), the whole side the
 * gap stands in, or the whole equation: the line's own left side «= …», or just «= …». Code tries the readings in
 * order and takes the first that holds; when none does, the verdict is the first reading's.
 *
 * A whole side is matched against the line as written first: «2xeˣ + x²eˣ» for «2xeˣ + □» is the fragment x²eˣ, so a
 * right answer keeps the line's own form. A side that can't be matched (eˣ(2x + x²)) is a reading of its own, checked
 * as the whole side.
 */
import type { BoardView } from "./content";
import { CONSTANTS, GAP, GAP_NAME, keyOf, parseExpr, parseLine, toGiac, walk, type CasNode } from "./expr";
import { gapExpression } from "./gap-input";
import { applyOps } from "./stream";

/** The longest answer a gap takes. */
export const MAX_GAP_ANSWER = 200;

/** `luke`: what goes in the box. `side`: the whole side the box stands in. */
export type GapReading = {
  kind: "luke" | "side";
  /** The reading's answer as Giac text: the fragment, or the side. */
  answer: string;
  /** The line's source with the answer put in. */
  filled: string;
};

export type GapAnswerReading = {
  /** What the student wrote, as Giac text: an expression, or an equation («f'(x)=…», «=…»). */
  typed: string;
  /** In the order they are tried; the first is the one a verdict is given on when none holds. */
  readings: GapReading[];
};

export type ReadOptions = {
  /** The board's role names, which an answer may use. */
  names?: ReadonlySet<string>;
  /** For a line that goes on from the one before («= 2xeˣ + □»): the left side it goes on from, as Giac text. */
  lhs?: string | null;
  /**
   * The board's variables (boardVariables), which an answer may use besides the line's own: an answer that names
   * another (j·a from «ja») is not an answer but a message to the tutor.
   */
  variables?: ReadonlySet<string>;
};

const RELATIONS = /<|>|≤|≥|≠|!=|==/;

const hasGap = (n: CasNode) => [...walk(n)].some((c) => c.t === "sym" && c.name === GAP_NAME);
const isGap = (n: CasNode) => n.t === "sym" && n.name === GAP_NAME;

/** The names in an expression that stand for a variable: not a constant, not the gap. */
function variablesOf(n: CasNode): string[] {
  return [...walk(n)].flatMap((c) => (c.t === "sym" && c.name !== GAP_NAME && !CONSTANTS.has(c.name) ? [c.name] : []));
}

/** The variables a board's lines use (their Giac sources), which an answer to one of its gaps may use. */
export function boardVariables(sources: readonly (string | null)[], names?: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  for (const source of sources) {
    const parsed = source ? parseLine(source, { names, gap: true }) : null;
    if (parsed?.ok) for (const name of variablesOf(parsed.line.node)) found.add(name);
  }
  return found;
}

/**
 * Reads what the student wrote as an answer to the gap in `source` (a line's Giac text with □). Null when it isn't an
 * answer: not maths, a relation other than «=», more than one «=», or an equation with another left side.
 */
export function readGapAnswer(source: string, typed: string, options: ReadOptions = {}): GapAnswerReading | null {
  const names = options.names ?? new Set<string>();
  // A sentence's full stop goes; every operator stays (3! is not 3).
  const text = typed.trim().replace(/\.+$/, "").trim();
  if (!text || text.length > MAX_GAP_ANSWER || text.includes(GAP) || RELATIONS.test(text)) return null;
  const line = parseLine(source, { names, gap: true });
  if (!line.ok) return null;
  const { node, lead } = line.line;

  // The side the gap stands in, what the line says before it, and whether that is «=».
  let side: CasNode;
  let left: CasNode | null = null;
  let equals: boolean;
  let rebuild: (s: CasNode) => CasNode;
  if (node.t === "rel") {
    const k = node.xs.findIndex(hasGap);
    if (k < 0) return null;
    side = node.xs[k];
    left = k > 0 ? node.xs[0] : null;
    equals = k > 0 && (node.ops[k - 1] === "=" || node.ops[k - 1] === "==");
    rebuild = (s) => ({ ...node, xs: node.xs.map((x, i) => (i === k ? s : x)) });
  } else {
    if (!hasGap(node)) return null;
    side = node;
    equals = lead === "=";
    if (equals && options.lhs) {
      const before = parseExpr(options.lhs, { names });
      left = before.ok ? before.node : null;
    }
    rebuild = (s) => s;
  }
  const write = (n: CasNode) => `${lead ?? ""}${toGiac(n)}`;

  // «L = E», «= E» or a bare E.
  const sides = text.split("=");
  if (sides.length > 2) return null;
  const equation = sides.length === 2;
  if (equation) {
    if (!equals) return null;
    const own = sides[0].trim();
    if (own) {
      const written = parseExpr(gapExpression(own, names), { names });
      if (!written.ok || !left || keyOf(written.node) !== keyOf(left)) return null;
    }
  }
  const expression = parseExpr(gapExpression(equation ? sides[1] : text, names), { names });
  if (!expression.ok) return null;
  const e = expression.node;
  // Only the variables the line, the line it goes on from, the board and its roles have: anything else is a message.
  const known = new Set([...variablesOf(node), ...(left ? variablesOf(left) : []), ...(options.variables ?? []), ...names]);
  if (variablesOf(e).some((name) => !known.has(name))) return null;

  const readings: GapReading[] = [];
  const add = (reading: GapReading) => {
    if (!readings.some((r) => r.filled === reading.filled)) readings.push(reading);
  };
  const fragment = (f: CasNode): GapReading => {
    const answer = toGiac(f);
    return { kind: "luke", answer, filled: source.replaceAll(GAP, `(${answer})`) };
  };
  // A whole side written in the line's own form is read as the fragment it fills, before anything else: the student
  // clearly wrote the side. Then the answer as the fragment, then as the whole side.
  const matched = isGap(side) ? null : matchGap(side, e);
  if (matched) add(fragment(matched));
  if (!equation || isGap(side)) add(fragment(e));
  if (!isGap(side)) add({ kind: "side", answer: toGiac(e), filled: write(rebuild(e)) });
  const own = equation ? `${sides[0].trim() && left ? toGiac(left) : ""}=${toGiac(e)}` : toGiac(e);
  return { typed: own, readings };
}

/**
 * For a line that goes on from the one before (no left side of its own), the left side it goes on from: the nearest
 * line above with one. Lines are Giac sources, the gap's own line at `index`.
 */
export function leftSideBefore(sources: readonly (string | null)[], index: number, names?: ReadonlySet<string>): string | null {
  for (let i = index - 1; i >= 0; i--) {
    const source = sources[i];
    if (!source) continue;
    const parsed = parseLine(source, { names, gap: true });
    if (!parsed.ok) continue;
    if (parsed.line.node.t === "rel" && !parsed.line.lead) return toGiac(parsed.line.node.xs[0]);
    if (!parsed.line.lead) return null;
  }
  return null;
}

/** An open gap the page shows: what the chat input answers, and what fills its box as the student types. */
export type OpenGap = {
  gap: string;
  /** The gap's instance: an answer names it, so it can't fill a later gap with the same id. */
  key: string;
  /** The line's number in its field, as the box's name says it: «linje 3». */
  number: number;
  /** The line's Giac text with □. */
  source: string;
  /** For a line that goes on from the one before: the left side it goes on from. */
  lhs: string | null;
  /** The board's variables, which an answer may use. */
  variables: string[];
};

/** The open gaps drawn on the board, in reading order. */
export function openGaps(view: BoardView): OpenGap[] {
  const names = new Set(view.legend.map((l) => l.name.replace(/'$/, "")));
  const variables = [...boardVariables(view.fields.flatMap((f) => ("lines" in f ? f.lines.map((l) => l.source) : [])), names)];
  return view.fields.flatMap((f) => {
    if (!("lines" in f)) return [];
    const sources = f.lines.map((l) => l.source);
    return f.lines.flatMap((l, i) =>
      l.gap && l.gapKey ? [{ gap: l.gap, key: l.gapKey, number: i + 1, source: l.source, lhs: leftSideBefore(sources, i, names), variables }] : []
    );
  });
}

type Term = { minus: boolean; x: CasNode };

function termsOf(n: CasNode): Term[] {
  if (n.t === "add") {
    return n.terms.flatMap((t) => termsOf(t.x).map((inner) => ({ minus: t.minus !== inner.minus, x: inner.x })));
  }
  if (n.t === "neg") return termsOf(n.x).map((t) => ({ minus: !t.minus, x: t.x }));
  return [{ minus: false, x: n }];
}

function factorsOf(n: CasNode): CasNode[] {
  return n.t === "mul" ? n.factors.flatMap(factorsOf) : [n];
}

const sum = (terms: Term[]): CasNode =>
  terms.length === 1 ? (terms[0].minus ? { t: "neg", x: terms[0].x } : terms[0].x) : { t: "add", terms };

/** Takes, for each item in `want`, a distinct item of `have` with the same key; what is left over, or null. */
function takeAll<T>(want: readonly T[], have: readonly T[], key: (t: T) => string): T[] | null {
  const left = [...have];
  for (const w of want) {
    const i = left.findIndex((h) => key(h) === key(w));
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return left;
}

const termKey = (t: Term) => `${t.minus ? "-" : "+"}${keyOf(t.x)}`;

/** Every child, the base of eˣ included (children() leaves it out for addressing). */
function parts(n: CasNode): CasNode[] {
  switch (n.t) {
    case "pow":
      return [n.b, n.e];
    case "div":
      return [n.n, n.d];
    case "neg":
    case "fact":
    case "prime":
      return [n.x];
    case "call":
      return n.args;
    case "rel":
    case "logic":
      return n.xs;
    case "list":
      return n.items;
    case "range":
      return [n.from, n.to];
    case "add":
      return n.terms.map((t) => t.x);
    case "mul":
      return n.factors;
    default:
      return [];
  }
}

/** What a node is apart from its children: the same shape is needed to look inside. */
function shape(n: CasNode): string {
  switch (n.t) {
    case "call":
      return `call:${n.name}:${n.primes}:${n.args.length}`;
    case "prime":
      return `prime:${n.n}`;
    case "rel":
    case "logic":
      return `${n.t}:${n.ops.join(",")}`;
    case "list":
      return `list:${n.items.length}`;
    default:
      return n.t;
  }
}

/**
 * What stands in the gap when `pattern` (with □) is written as `node`, or null when the two don't have the same form.
 * Sums and products match whatever order their other terms are in; the gap's own term may take several.
 */
export function matchGap(pattern: CasNode, node: CasNode): CasNode | null {
  if (isGap(pattern)) return node;
  if (!hasGap(pattern)) return null;

  if (pattern.t === "add") {
    const want = termsOf(pattern);
    const have = termsOf(node);
    const g = want.findIndex((t) => hasGap(t.x));
    const others = want.filter((_, i) => i !== g);
    if (want.slice(g + 1).some((t) => hasGap(t.x))) return null;
    const left = takeAll(others, have, termKey);
    if (!left || left.length === 0) return null;
    if (isGap(want[g].x)) return sum(want[g].minus ? left.map((t) => ({ minus: !t.minus, x: t.x })) : left);
    if (left.length !== 1 || left[0].minus !== want[g].minus) return null;
    return matchGap(want[g].x, left[0].x);
  }

  if (pattern.t === "mul") {
    const want = factorsOf(pattern);
    const have = factorsOf(node);
    const g = want.findIndex(hasGap);
    if (want.slice(g + 1).some(hasGap)) return null;
    const left = takeAll(
      want.filter((_, i) => i !== g),
      have,
      keyOf
    );
    if (!left || left.length === 0) return null;
    if (isGap(want[g])) return left.length === 1 ? left[0] : { t: "mul", factors: left };
    return left.length === 1 ? matchGap(want[g], left[0]) : null;
  }

  if (shape(pattern) !== shape(node)) return null;
  const want = parts(pattern);
  const have = parts(node);
  if (want.length !== have.length) return null;
  let found: CasNode | null = null;
  for (const [i, w] of want.entries()) {
    if (hasGap(w)) {
      if (found) return null;
      found = matchGap(w, have[i]);
      if (!found) return null;
    } else if (keyOf(w) !== keyOf(have[i])) {
      return null;
    }
  }
  return found;
}

/**
 * At a «Neste» stop, the gap the steps waiting behind it open, when the board shows none: the tutor has asked for it
 * already, and a student who is ahead may type it before pressing «Neste». Only a whole equation with the gap's own
 * left side answers it (answersGapBehindStop); anything else stays a message. `names`: the roles the board will have.
 */
export function gapBehindStop(view: BoardView, pending: readonly { ops: Parameters<typeof applyOps>[1] }[]): (OpenGap & { names: string[] }) | null {
  if (!pending.length || openGaps(view).length) return null;
  let after = view;
  for (const step of pending) after = applyOps(after, step.ops);
  const open = openGaps(after);
  if (open.length !== 1) return null;
  return { ...open[0], names: after.legend.map((l) => l.name.replace(/'$/, "")) };
}

/** Whether what was typed at the stop answers the gap behind it: an equation whose left side is the gap's own. */
export function answersGapBehindStop(gap: OpenGap & { names: string[] }, typed: string): boolean {
  // A left side of its own, which readGapAnswer holds to the gap's: «= 2x» alone names no gap the student can't see.
  if (!typed.split("=")[0].trim() || !typed.includes("=")) return false;
  return readGapAnswer(gap.source, typed, { names: new Set(gap.names), lhs: gap.lhs, variables: new Set(gap.variables) }) !== null;
}
