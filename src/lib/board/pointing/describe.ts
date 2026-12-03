/**
 * What a target is, in the student's words: the pointer chip («Peker på 2x i linje 2 på arket ditt»), the chips that
 * widen a choice, and what a screen reader says for a node of the keyboard tree. Terms are read with P1's speech from
 * the tree; maths is shown typeset, never as CAS syntax.
 */
import { casToLatex } from "@/lib/math/cas-latex";
import type { FieldView, TermView } from "../content";
import { ROLE_SLOTS, type RoleSlot } from "../roles";
import { plainLatex } from "../terms";
import { approx, curveAt, holeNear } from "./graph";
import { pathOf, type Direction, type Tavlepeking } from "./schema";
import { signColumns, type PointNode, type PointTree } from "./tree";

/** A piece of a description: words, or a formula to typeset (with how it is said, and its role's colour). */
export type Piece = { text: string } | { latex: string; say: string; slot?: RoleSlot };
export type Phrase = Piece[];

const t = (text: string): Piece => ({ text });

/** A phrase as plain words, for a screen reader and a plain label. */
export const spoken = (phrase: Phrase) =>
  phrase
    .map((p) => ("text" in p ? p.text : p.say))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** A short value the board typeset (a table cell, a point's x) in words; «en verdi» when it can't be read. */
export function latexWords(latex: string): string {
  let s = plainLatex(latex)
    .replace(/\{,\}/g, ",")
    .replace(/\\(?:left|right|displaystyle)(?![a-zA-Z])/g, "")
    .replace(/\\infty/g, " uendelig ")
    .replace(/\\pi(?![a-zA-Z])/g, " pi ")
    .replace(/\\(?:ln|lg|log|sin|cos|tan)(?![a-zA-Z])/g, (m) => ` ${m.slice(1)} `)
    .replace(/\\cdot(?![a-zA-Z])/g, " ganger ")
    .replace(/\\text\{([^{}]*)\}/g, " $1 ");
  // From the inside out.
  for (let before = ""; before !== s; ) {
    before = s;
    s = s
      .replace(/\^\{2\}|\^2/g, " i andre ")
      .replace(/\^\{([^{}]*)\}|\^(\w)/g, (_, a, b) => ` opphøyd i ${a ?? b} `)
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, " $1 delt på $2 ")
      .replace(/\\sqrt\{([^{}]*)\}/g, " roten av $1 ");
  }
  s = s
    .replace(/([a-zA-Z])''\(([^()]*)\)/g, "$1 dobbeltderivert av $2")
    .replace(/([a-zA-Z])'\(([^()]*)\)/g, "$1 derivert av $2")
    .replace(/\b([a-zA-Z])\(([^()]*)\)/g, "$1 av $2")
    .replace(/(^|\()\s*-/g, "$1minus ")
    .replace(/-/g, " minus ")
    .replace(/\+/g, " pluss ")
    .replace(/=/g, " er lik ")
    .replace(/\\[,;! ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !s || /[\\{}^_]/.test(s) ? "en verdi" : s;
}

const value = (latex: string, slot?: RoleSlot): Piece => ({ latex, say: latexWords(latex), ...(slot ? { slot } : {}) });

const number = (x: number) => approx(x);

/** «utregningen», «arket ditt», …, and the word that goes before it. */
export function fieldName(field: FieldView): { name: string; in: string } {
  switch (field.kind) {
    case "oppgave":
      return { name: "oppgaven", in: "i" };
    case "utregning":
      return { name: field.lines.every((l) => l.role === "regel") ? "regelen" : "utregningen", in: "i" };
    case "elevarbeid":
      return field.source === "bilde" ? { name: "arket ditt", in: "på" } : { name: "arbeidet ditt", in: "i" };
    case "graf":
      return { name: "grafen", in: "i" };
    case "tabell":
      return { name: "tabellen", in: "i" };
    case "fortegnslinje":
      return { name: "fortegnslinja", in: "på" };
    case "tallinje":
      return { name: "tallinja", in: "på" };
    case "notat":
      return { name: "notatet", in: "i" };
  }
}

export const fieldOf = (tree: PointTree, id: string) => tree.view.fields.find((f) => f.id === id)!;

const lineName = (tree: PointTree, node: PointNode): string => {
  const field = fieldName(fieldOf(tree, node.field));
  return `linje ${node.line!.number} ${field.in} ${field.name}`;
};

/** What a term is within its parent, from the last step of its path (see terms.ts). */
function termWord(path: string): string {
  const seg = path.slice(path.lastIndexOf(".") + 1);
  if (seg.includes("-")) return "uttrykket";
  if (seg === "v") return "venstre side";
  if (seg === "h") return "høyre side";
  if (seg === "n") return "telleren";
  if (seg === "d") return "nevneren";
  if (seg === "b") return "grunntallet";
  if (seg === "e") return "eksponenten";
  const kind = seg.charAt(0);
  const number = seg.slice(1);
  if (kind === "t" && number) return "leddet";
  if (kind === "f" && number) return "faktoren";
  if (kind === "a" && number) return "argumentet";
  if (kind === "s" && number) return `side ${number}`;
  if (kind === "k" && number) return "komponenten";
  if (kind === "l" && number) return "delen";
  return "uttrykket";
}

const isSide = (node: PointNode) => /\.[vh]$/.test(node.path) && node.parent === node.line?.view.id;

/** A term typeset on its own, with its role's colour; words when it can't be typeset. Never the CAS text. */
export function termPiece(term: TermView): Piece {
  if (term.gap) return t("luka");
  const latex = casToLatex(term.giac);
  const say = term.speech ?? "et uttrykk";
  return latex === null ? t(term.speech ?? "et uttrykk med luke") : { latex, say, ...(term.slot && ROLE_SLOTS.includes(term.slot) ? { slot: term.slot } : {}) };
}

function roleWords(term: TermView | undefined): string {
  if (!term?.roles.length) return "";
  const names = term.roles.map((r) => r.replace(/['′]+$/, (p) => (p.length > 1 ? " dobbeltderivert" : " derivert")));
  return `, rolle ${names.join(" og ")}`;
}

/** A table's column by its place: 0 is x. */
const columnHeader = (field: Extract<FieldView, { kind: "tabell" }>, col: number) => field.header[col] ?? "x";

/** A sign chart's column: «ved x = …», «mellom … og …», «før …», «etter …». */
export function signPlace(field: Extract<FieldView, { kind: "fortegnslinje" }>, col: number): Phrase {
  const column = signColumns(field.points.length)[col];
  const p = field.points;
  if (column.point !== undefined) return [t("ved "), value(`x = ${p[column.point]}`)];
  const k = column.interval!;
  if (!p.length) return [t("for alle x")];
  if (k === 0) return [t("før "), value(p[0])];
  if (k === p.length) return [t("etter "), value(p[p.length - 1])];
  return [t("mellom "), value(p[k - 1]), t(" og "), value(p[k])];
}

/** The ends of a number line's interval, written as the line writes them. */
export function intervalEnds(field: Extract<FieldView, { kind: "tallinje" }>, index: number): Phrase {
  const interval = field.intervals[index];
  const label = (x: number) => value(field.points.find((p) => p.x === x)?.label ?? String(Number(x.toPrecision(6))).replace(".", "{,}"));
  return [t("fra "), interval.from === null ? t("minus uendelig") : label(interval.from), t(" til "), interval.to === null ? t("uendelig") : label(interval.to)];
}

const OBJECT_WORDS = {
  kurve: "grafen til",
  punkt: "punktet",
  hull: "hullet",
  linje: "linja",
  tangent: "tangenten",
  segment: "linjestykket",
  vektor: "vektoren",
  område: "området",
  intervall: "intervallet",
  asymptote: "asymptoten",
  verdi: "verdien",
} as const;

/** A node as the student would name it, with where it is: «faktoren 2x i linje 2 på arket ditt». */
export function nodePhrase(tree: PointTree, path: string, options: { word?: boolean } = {}): Phrase {
  const node = tree.nodes.get(path);
  if (!node) return [t("noe på tavla")];
  const field = fieldOf(tree, node.field);
  const where = fieldName(field);
  switch (node.kind) {
    case "felt":
      return [t(where.name)];
    case "linje":
      return [t(lineName(tree, node))];
    case "ledd": {
      const term = node.term!;
      const piece = termPiece(term);
      const side = isSide(node);
      // «x» alone doesn't say which x: an exponent, a numerator, a denominator or a base is named.
      const named = options.word || /\.[enbd]$/.test(path);
      const word = side ? `${termWord(path)}: ` : named && !term.gap ? `${termWord(path)} ` : "";
      return [t(word), piece, t(`${options.word ? roleWords(term) : ""} i ${lineName(tree, node)}`)];
    }
    case "rad": {
      if (field.kind === "tabell") return [t("raden "), value(`x = ${field.rows[node.row!].x}`), t(" i tabellen")];
      if (field.kind === "fortegnslinje") return [t("raden "), value(field.rows[node.row!].label), t(" på fortegnslinja")];
      break;
    }
    case "celle": {
      if (field.kind !== "tabell") break;
      const row = field.rows[node.row!];
      const cell = node.col === 0 ? row.x : row.cells[node.col! - 1];
      return [value(cell), t(" i kolonnen "), value(columnHeader(field, node.col!)), t(`, rad ${node.row! + 1} i tabellen`)];
    }
    case "fortegn": {
      if (field.kind !== "fortegnslinje") break;
      return [t("fortegnet til "), value(field.rows[node.row!].label), t(" "), ...signPlace(field, node.col!), t(" på fortegnslinja")];
    }
    case "tallpunkt":
      if (field.kind !== "tallinje") break;
      return [t("punktet "), value(field.points[node.col!].label), t(" på tallinja")];
    case "intervall":
      if (field.kind !== "tallinje") break;
      return [t("intervallet "), ...intervalEnds(field, node.col!), t(" på tallinja")];
    case "grafobjekt": {
      if (field.kind !== "graf") break;
      const o = field.objects[node.col!];
      if (o.kind === "område") return [t(`området under ${o.curve} i grafen`)];
      if (o.kind === "verdi") return [t("verdien "), value(o.name), t(" ved grafen")];
      return [t(`${OBJECT_WORDS[o.kind]} ${o.id}${o.kind === "kurve" ? "" : " i grafen"}`)];
    }
  }
  return [t(`noe ${where.in} ${where.name}`)];
}

/** The face of a chip that widens a choice: short, the maths itself where there is some. */
export function chipFace(tree: PointTree, path: string): Phrase {
  const node = tree.nodes.get(path);
  if (!node) return [t("?")];
  const field = fieldOf(tree, node.field);
  switch (node.kind) {
    case "felt":
      return [t(`hele ${field.kind === "elevarbeid" && field.source === "bilde" ? "arket" : fieldName(field).name}`)];
    case "linje":
      return [t("hele linja")];
    case "ledd":
      return isSide(node) && node.children.length ? [t(`hele ${termWord(path)}`)] : [termPiece(node.term!)];
    case "rad":
      return [t("hele raden")];
    case "celle": {
      if (field.kind !== "tabell") break;
      const row = field.rows[node.row!];
      return [value(node.col === 0 ? row.x : row.cells[node.col! - 1])];
    }
    case "fortegn":
      return field.kind === "fortegnslinje" ? signPlace(field, node.col!) : [t("?")];
    case "tallpunkt":
      return field.kind === "tallinje" ? [value(field.points[node.col!].label)] : [t("?")];
    case "intervall":
      return field.kind === "tallinje" ? intervalEnds(field, node.col!) : [t("?")];
    case "grafobjekt": {
      if (field.kind !== "graf") break;
      const o = field.objects[node.col!];
      return [t(o.kind === "verdi" || o.kind === "område" ? OBJECT_WORDS[o.kind] : `${o.kind === "kurve" ? "grafen" : OBJECT_WORDS[o.kind]} ${o.id}`)];
    }
  }
  return [t("?")];
}

const DIRECTION_WORDS: Record<Direction, string> = { over: "over", under: "under", venstre: "til venstre for", høyre: "til høyre for" };

/** What a graph spot is: on a curve at x, at a point, or in the plane. */
function spotPhrase(tree: PointTree, p: Tavlepeking): Phrase {
  const plan = p.plan!;
  const field = fieldOf(tree, plan.graf);
  const node = p.mål[0].sti ? tree.nodes.get(p.mål[0].sti) : undefined;
  if (field.kind === "graf" && node?.kind === "grafobjekt") {
    const o = field.objects[node.col!];
    if (o.kind === "kurve") {
      const hole = holeNear(field, o.id, plan.x);
      if (hole) return [t(`hullet i grafen til ${o.id} ved x = ${number(hole.x)}`)];
      return curveAt(field, o.id, plan.x) ? [t(`grafen til ${o.id} ved x ≈ ${number(plan.x)}`)] : [t(`grafen til ${o.id}`)];
    }
    return nodePhrase(tree, node.path);
  }
  return [t(`punktet (${number(plan.x)}; ${number(plan.y)}) i grafen`)];
}

/** Several things in one pointing: terms of one line are named together. */
function several(tree: PointTree, paths: string[]): Phrase {
  const nodes = paths.map((p) => tree.nodes.get(p)!);
  const line = nodes[0]?.line?.view.id;
  const together = nodes.every((n) => n.kind === "ledd" && n.line!.view.id === line);
  const parts = nodes.map((n) => (together ? [termPiece(n.term!)] : nodePhrase(tree, n.path)));
  const joined = parts.flatMap((part, i) => (i === 0 ? part : [t(i === parts.length - 1 ? " og " : ", "), ...part]));
  return together ? [...joined, t(` i ${lineName(tree, nodes[0])}`)] : joined;
}

/** The whole pointing in words, after «Peker på». Every target must be in the tree. */
export function pointingPhrase(tree: PointTree, p: Tavlepeking): Phrase {
  if (p.plan) return spotPhrase(tree, p);
  const paths = p.mål.map(pathOf);
  if (p.retning) {
    const other = paths[1] ? [t(", mot "), ...nodePhrase(tree, paths[1])] : [];
    return [t(`tom plass ${DIRECTION_WORDS[p.retning]} `), ...nodePhrase(tree, paths[0]), ...other];
  }
  return paths.length > 1 ? several(tree, paths) : nodePhrase(tree, paths[0]);
}
