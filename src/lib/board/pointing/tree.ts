/**
 * Everything on a board that can be pointed at, as one tree: fields → lines → terms (down to one exponent), a table's
 * rows and cells, a sign chart's rows with their intervals and points, a number line's points and intervals, and a
 * graph's objects. The same tree widens a choice (up, down and sideways), is walked with the keyboard, and is what the
 * server checks a pointing against. It is built from the drawn board alone, so client and server see the same paths.
 */
import { objectPath, TARGET_PATH, type BoardView, type FieldView, type LineView, type TermView } from "../content";
import { isPendingSheet } from "../sheet";

export type NodeKind = "felt" | "linje" | "ledd" | "rad" | "celle" | "fortegn" | "tallpunkt" | "intervall" | "grafobjekt";

export type PointNode = {
  path: string;
  field: string;
  kind: NodeKind;
  parent: string | null;
  children: string[];
  /** Of a line or a term: the line, and its number in the field from 1. */
  line?: { view: LineView; number: number };
  term?: TermView;
  /** Of a table or sign chart row and cell, counted from 0; a number line's point or interval by its own index. */
  row?: number;
  col?: number;
};

export type PointTree = {
  view: BoardView;
  nodes: ReadonlyMap<string, PointNode>;
  /** The fields, in the order they stand in the document. */
  roots: readonly string[];
};

/** A sign chart's columns from the left: interval 1, point 1, interval 2, …, the last interval. */
export function signColumns(points: number): { seg: string; interval?: number; point?: number }[] {
  return Array.from({ length: points * 2 + 1 }, (_, i) =>
    i % 2 ? { seg: `p${(i + 1) / 2}`, point: (i - 1) / 2 } : { seg: `i${i / 2 + 1}`, interval: i / 2 },
  );
}

/** Which of a number line's points and intervals a number's dot belongs to: its own point, else the interval it ends. */
export function numberLinePath(field: Extract<FieldView, { kind: "tallinje" }>, x: number): string | null {
  const point = field.points.findIndex((p) => p.x === x);
  if (point >= 0) return `${field.id}.p${point + 1}`;
  // Of two stretches ending there, the one the number is in.
  const held = field.intervals.findIndex((i) => (i.from === x && !i.openFrom) || (i.to === x && !i.openTo));
  const interval = held >= 0 ? held : field.intervals.findIndex((i) => i.from === x || i.to === x);
  return interval >= 0 ? `${field.id}.i${interval + 1}` : null;
}

/** A note fixed «ved» something else on the board is drawn there, as a note, not as a field (canvas/layout.ts). */
function standsElsewhere(view: BoardView, field: FieldView): boolean {
  if (field.kind !== "notat" || !field.at) return false;
  const at = field.at;
  if (at === field.id || at.startsWith(`${field.id}.`)) return false;
  return view.fields.some((f) => at === f.id || at.startsWith(`${f.id}.`));
}

export function pointTree(view: BoardView): PointTree {
  const nodes = new Map<string, PointNode>();
  const add = (node: Omit<PointNode, "children">) => {
    if (nodes.has(node.path)) return false;
    nodes.set(node.path, { ...node, children: [] });
    if (node.parent) nodes.get(node.parent)?.children.push(node.path);
    return true;
  };

  const roots: string[] = [];
  for (const field of view.fields) {
    // A sheet the student hasn't approved can't be pointed at: nothing on it is the student's work yet.
    if (standsElsewhere(view, field) || isPendingSheet(field)) continue;
    const id = field.id;
    if (!add({ path: id, field: id, kind: "felt", parent: null })) continue;
    roots.push(id);
    switch (field.kind) {
      case "utregning":
      case "elevarbeid":
        field.lines.forEach((view, i) => {
          const line = { view, number: i + 1 };
          const root = view.terms.find((t) => t.path === view.id);
          add({ path: view.id, field: id, kind: "linje", parent: id, line, term: root });
          const byPath = new Map(view.terms.map((t) => [t.path, t]));
          const walk = (term: TermView) => {
            for (const child of term.children) {
              const c = byPath.get(child);
              if (c && add({ path: c.path, field: id, kind: "ledd", parent: term.path, line, term: c })) walk(c);
            }
          };
          if (root) walk(root);
        });
        break;
      case "tabell":
        field.rows.forEach((row, r) => {
          const path = `${id}.r${r + 1}`;
          add({ path, field: id, kind: "rad", parent: id, row: r });
          for (let c = 0; c <= row.cells.length; c++) add({ path: `${path}.c${c}`, field: id, kind: "celle", parent: path, row: r, col: c });
        });
        break;
      case "fortegnslinje":
        field.rows.forEach((_, r) => {
          const path = `${id}.r${r + 1}`;
          add({ path, field: id, kind: "rad", parent: id, row: r });
          signColumns(field.points.length).forEach((column, c) => add({ path: `${path}.${column.seg}`, field: id, kind: "fortegn", parent: path, row: r, col: c }));
        });
        break;
      case "tallinje": {
        const items = [
          ...field.points.map((p, i) => ({ path: `${id}.p${i + 1}`, kind: "tallpunkt" as const, col: i, at: p.x })),
          ...field.intervals.map((v, i) => ({
            path: `${id}.i${i + 1}`,
            kind: "intervall" as const,
            col: i,
            at: v.from === null ? (v.to ?? 0) - 1e9 : v.to === null ? v.from + 1e9 : (v.from + v.to) / 2,
          })),
        ].sort((a, b) => a.at - b.at);
        for (const { path, kind, col } of items) add({ path, field: id, kind, parent: id, col });
        break;
      }
      case "graf":
        field.objects.forEach((o, i) => {
          const path = objectPath(id, o.id);
          if (TARGET_PATH.test(path)) add({ path, field: id, kind: "grafobjekt", parent: id, col: i });
        });
        break;
      default:
        break;
    }
  }
  return { view, nodes, roots };
}

/** A node and what it is part of, up to its field: what «utvid valget» walks. Empty for an unknown path. */
export function chainOf(tree: PointTree, path: string): string[] {
  const out: string[] = [];
  for (let node = tree.nodes.get(path); node; node = node.parent ? tree.nodes.get(node.parent) : undefined) out.push(node.path);
  return out;
}

/** The nodes beside a node, in order, itself included. */
export function siblingsOf(tree: PointTree, path: string): readonly string[] {
  const node = tree.nodes.get(path);
  if (!node) return [];
  return node.parent ? tree.nodes.get(node.parent)!.children : tree.roots;
}

/**
 * What a set of taken nodes amounts to: a node whose every child is taken stands for them («2x and eˣ» is the factor
 * 2x·eˣ), and nothing under a taken node is listed. A node with one child isn't made of it (the exponent is not the
 * power: the base has no node of its own). In reading order.
 */
export function collapse(tree: PointTree, taken: ReadonlySet<string>): string[] {
  const covered = new Set<string>();
  const visit = (path: string): boolean => {
    const node = tree.nodes.get(path)!;
    const below = node.children.map(visit);
    const all = taken.has(path) || (below.length > 1 && below.every(Boolean));
    // A field is never made of its parts: all lines of a calculation are still the lines.
    if (all && node.kind !== "felt") covered.add(path);
    return all && node.kind !== "felt";
  };
  tree.roots.forEach(visit);
  const out: string[] = [];
  const list = (path: string) => {
    if (covered.has(path)) out.push(path);
    else tree.nodes.get(path)!.children.forEach(list);
  };
  tree.roots.forEach(list);
  return out;
}

/**
 * What a target holds, as far as a pointing means it: two boards that give the same key for a path show the same thing
 * there. Null when the path isn't on the board. Redrawing, colouring or marking a term doesn't change it; other maths
 * on the same path does.
 */
export function contentKey(tree: PointTree, path: string): string | null {
  const node = tree.nodes.get(path);
  if (!node) return null;
  const field = tree.view.fields.find((f) => f.id === node.field)!;
  const held = (): unknown => {
    switch (node.kind) {
      case "felt":
        return field.kind === "oppgave" || field.kind === "notat" ? field.text : null;
      case "linje":
      case "ledd":
        return [node.line!.view.source || node.line!.view.align.rest, node.term?.giac ?? null];
      case "rad":
      case "celle":
      case "fortegn":
        if (field.kind === "tabell") return [field.header, field.rows[node.row!], node.col ?? null];
        return field.kind === "fortegnslinje" ? [field.points, field.rows[node.row!], node.col ?? null] : null;
      case "tallpunkt":
        return field.kind === "tallinje" ? field.points[node.col!] : null;
      case "intervall":
        return field.kind === "tallinje" ? field.intervals[node.col!] : null;
      case "grafobjekt":
        return field.kind === "graf" ? [field.objects[node.col!], field.parameters] : null;
    }
  };
  return JSON.stringify([field.kind, node.kind, held()]);
}

/** Everything a spot or a marker in a graph depends on; null when the field is no graph. */
export function graphKey(tree: PointTree, id: string): string | null {
  const field = tree.view.fields.find((f) => f.id === id);
  return field?.kind === "graf" ? JSON.stringify([field.x, field.objects, field.parameters]) : null;
}
