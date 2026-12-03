/**
 * The board's lines as KaTeX draws them (src/components/board/), shared with the `tavle` tool, which checks them on
 * the server before anything reaches the student. A line is standard LaTeX. The tutor's «tusj» over a part of it is
 * drawn by wrapping that part in \htmlClass{tavle-tusj}{…}; a line is split into parts the student can point at
 * separately at its top-level arrows («u = x^2 \to u' = 2x»); a «din tur» line has its gap at \square.
 */
import katex from "katex";
import { katexOptions } from "@/lib/math/katex";
import type { Board, BoardLine, BoardMark, Pointer } from "@/lib/ui-types";
import { isPointAt, markedPoint } from "@/lib/graph-data";

/** The class KaTeX gives the tutor's marker; styled in globals.css. */
export const MARK_CLASS = "tavle-tusj";

/** The gap the student fills in a «din tur» line. */
export const GAP = "\\square";

/**
 * Commands a board line may not use: links, images, raw HTML hooks, and macro definitions (a macro could build a
 * command this list doesn't see). Only the server adds \htmlClass, and only with the marker's class.
 */
const FORBIDDEN =
  /\\(href|url|includegraphics|html[A-Z]\w*|htmlClass|htmlId|htmlStyle|htmlData|def|gdef|edef|xdef|global|long|let|futurelet|newcommand|renewcommand|providecommand|DeclareMathOperator|csname|endcsname|expandafter|noexpand|char)(?![a-zA-Z])/;

/** Where a line splits into parts the student can point at: arrows and wide spaces between steps. */
const SPLIT = /^\\(to|rightarrow|Rightarrow|longrightarrow|Longrightarrow|implies|iff|Leftrightarrow|quad|qquad)(?![a-zA-Z])/;

/** KaTeX options for board LaTeX without the tutor's marks: nothing is trusted. */
export const BOARD_KATEX_PLAIN = { throwOnError: false, strict: "ignore", trust: false } as const;

/**
 * KaTeX options for a line with the tutor's marks: only \htmlClass with exactly the marker's class is trusted, which
 * is what `marked` puts in. Any other \htmlClass (or HTML command) is drawn as an error, not as HTML.
 */
export const BOARD_KATEX = {
  throwOnError: false,
  strict: "ignore",
  trust: (context: { command: string; class?: string }) => context.command === "\\htmlClass" && context.class === MARK_CLASS,
} as const;

/** Whether KaTeX can draw this LaTeX without an error. */
export function renders(latex: string): boolean {
  try {
    katex.renderToString(latex, katexOptions({ ...BOARD_KATEX, throwOnError: true }));
    return true;
  } catch {
    return false;
  }
}

/** Why a line's LaTeX can't go on the board, or null when it can. */
export function lineProblem(latex: string): string | null {
  if (!latex.trim()) return "er tom";
  if (/\$/.test(latex)) return "har $ i seg (skriv LaTeX uten $)";
  if (FORBIDDEN.test(latex)) return "bruker en kommando som ikke er lov på tavla";
  if (!renders(latex)) return "er ikke gyldig LaTeX (KaTeX kan ikke tegne den)";
  return null;
}

type Token = { at: number; end: number; kind: "split" | "gap" };

/**
 * Split points at the top level of a line: outside braces, \left…\right and environments. A split inside them would
 * cut the formula in two halves that can't be drawn.
 */
function topLevelTokens(latex: string): Token[] {
  const out: Token[] = [];
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    const c = latex[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "\\") {
      const rest = latex.slice(i);
      const command = /^\\([a-zA-Z]+|.)/.exec(rest)?.[0] ?? "\\";
      if (command === "\\left" || command === "\\begin") depth++;
      else if (command === "\\right" || command === "\\end") depth--;
      else if (depth === 0 && command === GAP) out.push({ at: i, end: i + command.length, kind: "gap" });
      else if (depth === 0 && SPLIT.test(rest)) out.push({ at: i, end: i + command.length, kind: "split" });
      i += command.length - 1;
    }
  }
  return out;
}

/** Whether a stretch of LaTeX has balanced braces and doesn't start inside a command name. */
function balanced(latex: string, start: number, end: number): boolean {
  if (/[a-zA-Z]/.test(latex[start] ?? "") && /\\[a-zA-Z]*$/.test(latex.slice(0, start))) return false;
  let depth = 0;
  for (let i = start; i < end; i++) {
    if (latex[i] === "\\") i++;
    else if (latex[i] === "{") depth++;
    else if (latex[i] === "}" && --depth < 0) return false;
  }
  return depth === 0 && !latex.slice(start, end).endsWith("\\");
}

/**
 * Where a sub-expression stands in a line, spacing aside («uv'» finds «u v'»), as character offsets into the line;
 * or why it can't be marked there.
 */
export function findPart(latex: string, part: string): { start: number; end: number } | string {
  const wanted = part.replace(/^\$+|\$+$/g, "").replace(/\s+/g, "");
  if (!wanted) return "utsnittet er tomt";
  // Offsets of the line's characters that aren't spaces, so a match in the compact text maps back to the line.
  const kept: number[] = [];
  for (let i = 0; i < latex.length; i++) if (!/\s/.test(latex[i])) kept.push(i);
  const compact = kept.map((i) => latex[i]).join("");
  let from = compact.indexOf(wanted);
  if (from === -1) return "utsnittet står ikke i linjen";
  while (from !== -1) {
    const start = kept[from];
    const end = kept[from + wanted.length - 1] + 1;
    if (balanced(latex, start, end) && renders(marked(latex, [{ line: 0, start, end, label: "" }]))) return { start, end };
    from = compact.indexOf(wanted, from + 1);
  }
  return "utsnittet er ikke et helt deluttrykk (klammene må gå opp)";
}

/** The line's LaTeX with the marks wrapped in \htmlClass. Marks must not overlap; offsets are into `latex`. */
export function marked(latex: string, marks: BoardMark[], offset = 0): string {
  const spans = marks
    .filter((m): m is BoardMark & { start: number; end: number } => m.start !== undefined && m.end !== undefined)
    .sort((a, b) => b.start - a.start);
  let out = latex;
  for (const m of spans) {
    const s = m.start - offset;
    const e = m.end - offset;
    out = `${out.slice(0, s)}\\htmlClass{${MARK_CLASS}}{${out.slice(s, e)}}${out.slice(e)}`;
  }
  return out;
}

/**
 * A piece of a drawn line: math, or the gap of a «din tur» line. A math piece keeps where it stands in the line
 * (`start`–`end`, offsets into the line's LaTeX), so a pointer can name it and the server can find it again;
 * `source` is that stretch, trimmed. `marked`: it carries the tutor's marks, the only LaTeX drawn with trust.
 */
export type Piece =
  | { kind: "math"; latex: string; source: string; start: number; end: number; pointable: boolean; marked: boolean }
  | { kind: "gap" };

type Span = BoardMark & { start: number; end: number };

/** The stretch `from`–`to` of a line as a math piece, spaces at its ends left out; null when it is only spaces. */
function mathPiece(latex: string, from: number, to: number, spans: Span[], pointable = true): Piece | null {
  const text = latex.slice(from, to);
  if (!text.trim()) return null;
  const start = from + (text.length - text.trimStart().length);
  const end = to - (text.length - text.trimEnd().length);
  const inside = spans.filter((m) => m.start >= from && m.end <= to);
  return { kind: "math", latex: marked(text, inside, from), source: latex.slice(start, end), start, end, pointable, marked: inside.length > 0 };
}

/**
 * A line as pieces to draw: its parts between top-level arrows (each one something the student can point at), the
 * arrows themselves, and the gap. When a part can't be drawn on its own, or a mark spans an arrow, the line is one piece.
 */
export function layoutLine(line: BoardLine, marks: BoardMark[]): Piece[] {
  const latex = line.latex;
  // Only a «din tur» line has a gap, and only its first \square is the gap; another one is just a square.
  let gapSeen = false;
  const usable = topLevelTokens(latex).filter(
    (t) => t.kind === "split" || (line.status === "din_tur" && !gapSeen && (gapSeen = true))
  );
  const spans = marks.filter((m): m is Span => m.start !== undefined && m.end !== undefined);
  const crossed = usable.some((t) => spans.some((m) => m.start < t.end && m.end > t.at));
  const drawable = (pieces: Piece[]) => pieces.every((p) => p.kind === "gap" || renders(p.latex));
  const single = (): Piece[] => [
    {
      kind: "math",
      latex: marked(latex, marks),
      source: latex,
      start: 0,
      end: latex.length,
      pointable: true,
      marked: spans.length > 0,
    },
  ];

  const whole = (): Piece[] => {
    const gap = usable.find((t) => t.kind === "gap");
    if (!gap || crossed) return single();
    // The line around its gap.
    const parts = [mathPiece(latex, 0, gap.at, spans), { kind: "gap" } as Piece, mathPiece(latex, gap.end, latex.length, spans)];
    const pieces = parts.filter((p): p is Piece => p !== null);
    return drawable(pieces) ? pieces : single();
  };

  if (!usable.length || crossed) return whole();

  const pieces: Piece[] = [];
  let last = 0;
  for (const t of usable) {
    const before = mathPiece(latex, last, t.at, spans);
    if (before) pieces.push(before);
    if (t.kind === "gap") pieces.push({ kind: "gap" });
    else pieces.push(mathPiece(latex, t.at, t.end, [], false)!);
    last = t.end;
  }
  const after = mathPiece(latex, last, latex.length, spans);
  if (after) pieces.push(after);
  return drawable(pieces) ? pieces : whole();
}

/** A line as plain text for the model and screen readers' labels: the LaTeX with the gap shown as «?». */
export const lineText = (latex: string) => latex.replace(/\\square(?![a-zA-Z])/g, "?");

/** A spot anywhere in the board's graph, as the board names it. */
export const PLOT_SPOT = "punktet";

/**
 * What the client says the student pointed at on a board: a line, or one part of it by its offsets; or a spot on the
 * board's graph by its label (a marked point, with its place `point` among them; «kurven f»; or «punktet»). Only
 * references: the content comes from the stored board.
 */
export type BoardPointerRef =
  | { target: "board"; board: string; line: number; start?: number; end?: number }
  | { target: "board-graph"; board: string; label: string; x: number; y: number; point?: number };

const round3 = (v: number) => Number(v.toPrecision(3));

/**
 * The pointer as the tutor reads it, made from the stored board: the line's LaTeX (or the part's, which must be one of
 * the parts the board draws), or the graph spot with a marked point's own coordinates. Null when the reference names
 * nothing on this board.
 */
export function resolveBoardPointer(board: Board, ref: BoardPointerRef): Pointer | null {
  if (ref.board !== board.id) return null;
  if (ref.target === "board") {
    const line = board.lines[ref.line - 1];
    if (!line) return null;
    const base = { kind: "pointer", target: "board", board: board.id, line: ref.line } as const;
    if (ref.start === undefined && ref.end === undefined) return { ...base, latex: line.latex };
    const pieces = layoutLine(line, board.marks.filter((m) => m.line === ref.line));
    const piece = pieces.find((p) => p.kind === "math" && p.pointable && p.start === ref.start && p.end === ref.end);
    if (!piece || piece.kind !== "math" || pieces.length < 2) return null;
    return { ...base, start: piece.start, end: piece.end, latex: piece.source };
  }
  const graph = board.graph;
  if (!graph) return null;
  const base = { kind: "pointer", target: "board-graph", board: board.id } as const;
  // A spot anywhere in the plot, or on a curve, is where the student clicked: never a marked point, even one the
  // tutor happened to name like the spot. Rounded first, then held inside the axes, so rounding can't push it out.
  const spot = ref.point === undefined && (ref.label === PLOT_SPOT || graph.curves.some((c) => `kurven ${c.label}` === ref.label));
  if (spot) {
    const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(Math.max(round3(v), lo), hi);
    return { ...base, label: ref.label, x: clamp(ref.x, graph.x), y: clamp(ref.y, graph.y) };
  }
  // Labels repeat (two holes are both «hull»): by its place, or for a reference without one, by label and coordinates.
  const index = graph.points.findIndex((_, i) => isPointAt(graph, i, ref));
  return index < 0 ? null : { ...base, ...markedPoint(graph, index) };
}
