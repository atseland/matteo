/**
 * What a screen reader says for each node of the keyboard tree: P1's speech for terms and lines, with what code found
 * (✓, «holder ikke», the gap) and the marks on it, so the tree says everything the mark layer only draws. And what is
 * said when a mark appears.
 */
import type { BoardView, MarkView } from "@/lib/board/content";
import { latexWords, nodePhrase, spoken } from "@/lib/board/pointing/describe";
import type { PointNode, PointTree } from "@/lib/board/pointing/tree";
import { splitMath } from "@/lib/math/math-text";
import { arrowNumbers, describeMark, targetName } from "../layout";

/** A sentence from the board with its `$…$` read as words. */
const sentence = (text: string) =>
  splitMath(text)
    .map((p) => (p.kind === "text" ? p.text : latexWords(p.latex).replace("en verdi", "en formel")))
    .join("");

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function fieldWords(tree: PointTree, node: PointNode): string {
  const field = tree.view.fields.find((f) => f.id === node.field)!;
  const name = spoken(nodePhrase(tree, node.path));
  switch (field.kind) {
    case "oppgave":
    case "notat":
      return `${name}: ${sentence(field.text)}`;
    case "utregning":
    case "elevarbeid":
      return `${name}, ${plural(field.lines.length, "linje", "linjer")}${field.kind === "elevarbeid" && !field.confirmed ? ", avlesningen er ikke bekreftet" : ""}`;
    case "tabell":
      return `${name}, ${plural(field.rows.length, "rad", "rader")}`;
    case "fortegnslinje":
      return `${name}, ${plural(field.rows.length, "rad", "rader")}`;
    case "tallinje":
      return `${name}, ${plural(field.points.length, "punkt", "punkter")} og ${plural(field.intervals.length, "intervall", "intervaller")}`;
    case "graf": {
      const curves = field.objects.filter((o) => o.kind === "kurve").map((o) => o.id);
      return curves.length ? `${name} av ${curves.join(" og ")}. Enter starter en markør langs kurven` : name;
    }
  }
}

function lineWords(tree: PointTree, node: PointNode): string {
  const line = node.line!.view;
  const check = line.check === "ok" ? ", sjekket: stemmer" : line.check === "feil" ? ", sjekket: holder ikke" : "";
  const gap = line.gap ? ", med en luke" : line.missing ? `, med en tom boks: ${line.missing.label}` : "";
  return `${spoken(nodePhrase(tree, node.path))}: ${line.speech ?? "en formel"}${check}${gap}`;
}

/** The marks on exactly this path, as sentences. */
function marksOn(view: BoardView, path: string): string {
  const arrows = arrowNumbers(view.marks);
  const out = view.marks.flatMap((m) => {
    if (m.kind === "lapp") return m.target === path ? [`Lapp: ${sentence(m.text)}`] : [];
    const on = m.kind === "pil" ? m.from === path || m.to === path : m.target === path;
    return on ? [describeMark(view, m, arrows.get(m.id))] : [];
  });
  return out.join(" ");
}

export function nodeName(tree: PointTree, path: string): string {
  const node = tree.nodes.get(path);
  if (!node) return "noe på tavla";
  const base =
    node.kind === "felt"
      ? fieldWords(tree, node)
      : node.kind === "linje"
        ? lineWords(tree, node)
        : node.kind === "grafobjekt"
          ? `${spoken(nodePhrase(tree, path))}${isCurve(tree, node) ? ". Enter starter en markør langs kurven" : ""}`
          : spoken(nodePhrase(tree, path, { word: true }));
  const marks = marksOn(tree.view, path);
  return marks ? `${base}. ${marks}` : base;
}

function isCurve(tree: PointTree, node: PointNode) {
  const field = tree.view.fields.find((f) => f.id === node.field);
  return field?.kind === "graf" && field.objects[node.col!]?.kind === "kurve";
}

const key = (m: MarkView) => `${m.id} ${m.kind} ${m.kind === "pil" ? `${m.from} ${m.to}` : m.target} ${"text" in m ? (m.text ?? "") : ""}`;

export const markKeys = (view: BoardView) => new Set(view.marks.map(key));

/** The marks that weren't there before, in words: «Linje 2 i arbeidet ditt er ringet inn: den holder ikke.» */
export function newMarkWords(view: BoardView, before: ReadonlySet<string>): string {
  const arrows = arrowNumbers(view.marks);
  return view.marks
    .filter((m) => !before.has(key(m)))
    .map((m) => (m.kind === "lapp" ? `Ny lapp ved ${targetName(view, m.target)}: ${sentence(m.text)}.` : describeMark(view, m, arrows.get(m.id))))
    .join(" ");
}
