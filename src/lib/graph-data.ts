/**
 * A graph in the two other forms a student can read it in: a table of values and a description in Norwegian. Both are
 * made from the figure's data. Client-safe and pure; the server uses `tableXs` to pick the x values it has the CAS
 * compute when the graph is made (src/lib/ai/tools/graph.ts). Graphs saved without such a table get one read off the
 * sampled curve instead, marked as approximate.
 */
import { casToLatex } from "@/lib/math/cas-latex";
import { ticks } from "@/lib/plot";
import type { Figure } from "@/lib/ui-types";

/** A number as Norwegian text: decimal comma, real minus sign, at most `digits` significant digits. */
export function fmtNumber(v: number, digits = 4): string {
  if (Math.abs(v) < 1e-9) return "0";
  return v.toLocaleString("en-US", { maximumSignificantDigits: digits, useGrouping: false }).replace(".", ",").replace("-", "−");
}

/** A computed value: «≈» in front when the digits shown are not all of it. */
export function fmtValue(v: number, exact: boolean): string {
  const shown = Math.abs(v) < 1e-9 ? 0 : Number(v.toPrecision(6));
  const rounded = Math.abs(shown - v) > Math.max(Math.abs(v), 1) * 1e-9;
  return `${exact && !rounded ? "" : "≈ "}${fmtNumber(v, 6)}`;
}

/** A Giac expression as a student writes it: «(x^2-4)/(x-2)» becomes «(x² − 4)/(x − 2)». */
export function prettyExpression(expression: string): string {
  const raised: Record<string, string> = { "2": "²", "3": "³" };
  return expression
    .replace(/\s+/g, "")
    .replace(/\^([23])(?![\d.])/g, (_, n: string) => raised[n])
    .replace(/\*/g, "·")
    .replace(/\bsqrt\(/g, "√(")
    .replace(/\bpi\b/g, "π")
    .replace(/(?<=[\w)²³π])([+-])/g, " $1 ")
    .replace(/(<=|>=|==|<|>)/g, " $1 ")
    .replace(/<=/g, "≤")
    .replace(/>=/g, "≥")
    .replace(/,/g, ", ")
    .replace(/-/g, "−");
}

/** «f(x)», or the name alone when the tutor named the curve with its variable already («ln(x)»). */
export const curveName = (label: string) => (label.includes("(") ? label : `${label}(x)`);

/** «f(x) = …» for a curve as LaTeX, or null when its name or expression isn't one casToLatex understands. */
export function curveEquation(label: string, expression: string): string | null {
  const name = casToLatex(curveName(label));
  const body = casToLatex(expression);
  return name && body ? `${name} = ${body}` : null;
}

/** «f(x) = …» in a sentence: `$…$` math when it can be printed, otherwise readable text. */
export function curveEquationText(label: string, expression: string): string {
  const latex = curveEquation(label, expression);
  return latex ? `$${latex}$` : `${curveName(label)} = ${prettyExpression(expression)}`;
}

type Shape = Pick<Figure, "x" | "points" | "lines">;

/**
 * x values within the view, each once (numbers that differ only by rounding noise are one), in order. `exact` are the
 * graph's own coordinates, kept to the last digit; `picked` are chosen here, and lose the noise of their arithmetic.
 */
function inOrder(exact: number[], picked: number[], [lo, hi]: [number, number]): number[] {
  const tolerance = (hi - lo) * 1e-9;
  const out: number[] = [];
  for (const v of [...exact, ...picked.map((x) => Number(x.toPrecision(12)))]) {
    if (v < lo - tolerance || v > hi + tolerance) continue;
    if (!out.some((other) => Math.abs(other - v) <= tolerance)) out.push(v);
  }
  return out.sort((a, b) => a - b);
}

/** Where a graph breaks or may break: its holes and vertical lines, those the table looks closely at. */
function breaks(figure: Shape): number[] {
  const at = [
    ...figure.points.filter((p) => p.open).map((p) => p.x),
    ...figure.lines.filter((l) => l.axis === "x").map((l) => l.value),
  ].filter((x) => x >= figure.x[0] && x <= figure.x[1]);
  return [...new Set(at)].slice(0, 2);
}

/** How far from a point the table's nearest rows are: 0,1 (and 0,01), less on a very narrow graph. */
function nearStep([lo, hi]: [number, number]): number {
  const width = hi - lo;
  return width >= 1 ? 0.1 : 10 ** Math.floor(Math.log10(width / 10));
}

/**
 * The table's x values: closing in from both sides on each hole and vertical line (1,9 · 1,99 · 2 · 2,01 · 2,1), with
 * the marked points; on a graph without holes, round values across it and the marked points with a value on each side.
 */
export function tableXs(figure: Shape): number[] {
  const h = nearStep(figure.x);
  const marked = figure.points.filter((p) => !p.open).map((p) => p.x);
  const close = breaks(figure);
  if (close.length) {
    const around = close.flatMap((a) => [a - h, a - h / 10, a + h / 10, a + h]);
    return inOrder([...close, ...marked.slice(0, 4)], around, figure.x);
  }
  const sides = marked.length <= 2 ? marked.flatMap((a) => [a - h, a + h]) : [];
  return inOrder(marked.slice(0, 6), [...ticks(figure.x[0], figure.x[1], 6), ...sides], figure.x);
}

export type TableCell = { text: string; kind: "value" | "hole" | "undefined" | "missing" };
export type ValueTable = { rows: { x: number; special: boolean; cells: TableCell[] }[]; exact: boolean };

const same = (a: number, b: number, [lo, hi]: [number, number]) => Math.abs(a - b) <= (hi - lo) * 1e-9;

/** Why a curve has no value at x: a hole the tutor marked, or just not defined. */
function noValue(figure: Figure, x: number, near: (number | null)[]): TableCell {
  const tolerance = (figure.y[1] - figure.y[0]) * 0.25;
  // The hole is this curve's when the curve passes by it.
  const hole = figure.points.some(
    (p) => p.open && same(p.x, x, figure.x) && near.some((y) => y !== null && Math.abs(y - p.y) <= tolerance)
  );
  return hole ? { text: "ikke definert (hull)", kind: "hole" } : { text: "ikke definert", kind: "undefined" };
}

const isSpecial = (figure: Figure, x: number) => breaks(figure).some((a) => same(a, x, figure.x));

/** The values the CAS computed when the graph was made. */
function computedTable(figure: Figure, table: NonNullable<Figure["table"]>): ValueTable {
  return {
    exact: true,
    rows: table.x.map((x, row) => ({
      x,
      special: isSpecial(figure, x),
      cells: figure.curves.map((_, curve) => {
        const values = table.values[curve] ?? [];
        const v = values[row];
        if (typeof v === "number") return { text: fmtValue(v, true), kind: "value" as const };
        return noValue(figure, x, [values[row - 1] ?? null, values[row + 1] ?? null]);
      }),
    })),
  };
}

/**
 * For a graph saved without a table: the sampled points closest to the x values the table would have had. A missing
 * sample says nothing about the function (it may only be outside the view), so only the CAS's table says «ikke
 * definert».
 */
function sampledTable(figure: Figure): ValueTable {
  const curves = figure.curves.map((c) => new Map(c.segments.flat().map(([x, y]) => [x, y])));
  const xs = [...new Set(curves.flatMap((c) => [...c.keys()]))].sort((a, b) => a - b);
  const step = (figure.x[1] - figure.x[0]) / 240;
  const nearest = (target: number) =>
    xs.reduce<number | null>((best, x) => (best === null || Math.abs(x - target) < Math.abs(best - target) ? x : best), null);
  const close = breaks(figure);
  const wanted: number[] = [];
  for (const target of tableXs(figure)) {
    // Right at a break the sample would be rounded onto it; the neighbours below stand in.
    if (close.some((a) => Math.abs(a - target) < step * 2)) continue;
    const x = nearest(target);
    if (x !== null && Math.abs(x - target) <= step * 2) wanted.push(x);
  }
  for (const a of close) {
    const left = xs.filter((x) => x < a - step / 4).at(-1);
    const right = xs.find((x) => x > a + step / 4);
    wanted.push(...[left, right].filter((x): x is number => x !== undefined));
  }
  // At a marked hole of this curve a sample can only be a neighbour rounded onto it.
  const holeAt = (x: number, values: Map<number, number>) =>
    figure.points.some(
      (p) =>
        p.open &&
        same(p.x, x, figure.x) &&
        [...values].some(([at, y]) => Math.abs(at - x) <= step * 3 && Math.abs(y - p.y) <= (figure.y[1] - figure.y[0]) * 0.25)
    );
  return {
    exact: false,
    rows: inOrder(close, wanted, figure.x).map((x) => ({
      x,
      special: isSpecial(figure, x),
      cells: curves.map((values) => {
        const v = values.get(x);
        if (v !== undefined && !holeAt(x, values)) return { text: fmtValue(v, false), kind: "value" as const };
        return { text: "ikke tilgjengelig", kind: "missing" as const };
      }),
    })),
  };
}

export function valueTable(figure: Figure): ValueTable {
  return figure.table && figure.table.x.length ? computedTable(figure, figure.table) : sampledTable(figure);
}

const about = (v: number) => (Number(v.toPrecision(2)) === v ? "" : "ca. ") + fmtNumber(v, 2);

const STROKES = ["heltrukken", "stiplet", "prikket"];

const list = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} og ${items[items.length - 1]}`;

type Run = { direction: 1 | -1 | 0; from: number; to: number; fromY: number; toY: number };

/** The stretches where a curve rises, falls or stays level, read off its samples. */
function runs(figure: Figure, segments: [number, number][][]): Run[] {
  const height = figure.y[1] - figure.y[0];
  const step = (figure.x[1] - figure.x[0]) / 240;
  const out: Run[] = [];
  for (const segment of segments) {
    const own: Run[] = [];
    for (let i = 1; i < segment.length; i++) {
      const [[x0, y0], [x1, y1]] = [segment[i - 1], segment[i]];
      const direction = Math.abs(y1 - y0) <= height * 1e-9 ? 0 : y1 > y0 ? 1 : -1;
      const last = own.at(-1);
      // A flat step between two samples (a top, or rounding) belongs to the stretch around it.
      if (last && (last.direction === direction || direction === 0)) Object.assign(last, { to: x1, toY: y1 });
      else if (last && last.direction === 0) Object.assign(last, { direction, to: x1, toY: y1 });
      else own.push({ direction, from: x0, to: x1, fromY: y0, toY: y1 });
    }
    const before = out.at(-1);
    const first = own[0];
    // Across a hole the curve carries on; across an asymptote or a jump it doesn't.
    if (before && first && before.direction === first.direction && first.from - before.to <= step * 3 && Math.abs(first.fromY - before.toY) <= height * 0.1) {
      Object.assign(before, { to: first.to, toY: first.toY });
      own.shift();
    }
    out.push(...own);
  }
  return out;
}

function shapeSentence(figure: Figure, name: string, segments: [number, number][][]): string {
  const stretches = runs(figure, segments);
  if (!stretches.length) return `${name} har ingen verdier som vises i dette området.`;
  const verb = (d: number) => (d > 0 ? "stiger" : d < 0 ? "synker" : "er vannrett");
  const width = figure.x[1] - figure.x[0];
  const decimals = Math.max(0, Math.round(-Math.log10(width / 100)));
  const marked = figure.points.map((p) => p.x);
  // An end of the view is exact; elsewhere a marked point says where, and otherwise the sample, rounded.
  const at = (x: number) => {
    if (same(x, figure.x[0], figure.x) || Math.abs(x - figure.x[0]) < width * 1e-3) return `x = ${fmtNumber(figure.x[0])}`;
    if (Math.abs(x - figure.x[1]) < width * 1e-3) return `x = ${fmtNumber(figure.x[1])}`;
    const near = marked.find((m) => Math.abs(m - x) <= width / 80);
    return `x ≈ ${fmtNumber(near ?? Number(x.toFixed(decimals)), 6)}`;
  };
  if (stretches.every((r) => r.direction === stretches[0].direction)) {
    const whole = stretches.length === 1 ? "hele veien" : "på hver del av grafen";
    return `${name} ${verb(stretches[0].direction)} ${whole}.`;
  }
  if (stretches.length > 5) return `${name} går opp og ned flere ganger i dette området.`;
  return `${name} ${list(stretches.map((r) => `${verb(r.direction)} fra ${at(r.from)} til ${at(r.to)}`))}.`;
}

/** The graph in words, one sentence or short group of sentences per item. */
export function describeGraph(figure: Figure): string[] {
  // The equations as `$…$` math (src/lib/math/math-text.ts), drawn by KaTeX where the sentences are shown.
  const names = figure.curves.map((c) => curveEquationText(c.label, c.expression));
  const many = figure.curves.length > 1;
  const out = [
    `Grafen viser ${many ? list(names) : (names[0] ?? "ingen funksjon")}, for x fra ${fmtNumber(figure.x[0])} til ${fmtNumber(figure.x[1])}. ` +
      // The y-range is usually chosen from the curve, with odd ends nobody needs to hear exactly.
      `y-aksen går fra ${about(figure.y[0])} til ${about(figure.y[1])}.`,
  ];
  figure.curves.forEach((c, i) => {
    const name = `Kurven ${c.label}${many ? ` (${STROKES[i % STROKES.length]})` : ""}`;
    out.push(shapeSentence(figure, name, c.segments));
  });
  const table = valueTable(figure);
  for (const p of figure.points.filter((p) => p.open)) {
    const row = table.rows.find((r) => same(r.x, p.x, figure.x));
    const undefinedThere = row?.cells.some((c) => c.kind === "hole");
    out.push(
      `Hull i (${fmtNumber(p.x)}, ${fmtNumber(p.y)}): en åpen sirkel${undefinedThere ? " der funksjonen ikke er definert" : ""}.`
    );
  }
  const filled = figure.points.filter((p) => !p.open);
  if (filled.length) {
    out.push(
      `${filled.length === 1 ? "Markert punkt" : "Markerte punkter"}: ${list(filled.map((p) => describePoint(p.label, p.x, p.y)))}.`
    );
  }
  for (const l of figure.lines) {
    const direction = l.axis === "x" ? "loddrett" : "vannrett";
    out.push(`Stiplet ${direction} linje: ${l.axis} = ${fmtNumber(l.value)}${l.label ? ` («${l.label}»)` : ""}.`);
  }
  return out;
}

/** A point's name with its coordinates, unless the name already is the coordinates ("(0, 0)"). */
export function describePoint(label: string, x: number, y: number): string {
  return /\(\s*[-−]?[\d.,]+\s*[,;]\s*[-−]?[\d.,]+\s*\)/.test(label) ? label : `${label} (${fmtNumber(x)}, ${fmtNumber(y)})`;
}
