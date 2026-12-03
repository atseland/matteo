/**
 * The board's lines as KaTeX draws them (src/components/board/), shared with the `tavle` tool, which checks them on
 * the server before anything reaches the student. A line is standard LaTeX. The tutor's «tusj» over a part of it is
 * drawn by wrapping that part in \htmlClass{tavle-tusj}{…}; a line is split into parts the student can point at
 * separately at its top-level arrows («u = x^2 \to u' = 2x»); a «din tur» line has its gap at \square.
 */
import katex from "katex";
import type { BoardLine, BoardMark } from "@/lib/ui-types";

/** The class KaTeX gives the tutor's marker; styled in globals.css. */
export const MARK_CLASS = "tavle-tusj";

/** The gap the student fills in a «din tur» line. */
export const GAP = "\\square";

/** Commands a board line may not use: links, images, raw HTML hooks. Only the server adds \htmlClass. */
const FORBIDDEN = /\\(href|url|includegraphics|html[A-Z]\w*|htmlClass|htmlId|htmlStyle|htmlData)(?![a-zA-Z])/;

/** Where a line splits into parts the student can point at: arrows and wide spaces between steps. */
const SPLIT = /^\\(to|rightarrow|Rightarrow|longrightarrow|Longrightarrow|implies|iff|Leftrightarrow|quad|qquad)(?![a-zA-Z])/;

/** KaTeX options for the board: \htmlClass is trusted, because the only one in a line is the one this file puts in. */
export const BOARD_KATEX = {
  throwOnError: false,
  strict: "ignore",
  trust: (context: { command: string }) => context.command === "\\htmlClass",
} as const;

/** Whether KaTeX can draw this LaTeX without an error. */
export function renders(latex: string): boolean {
  try {
    katex.renderToString(latex, { ...BOARD_KATEX, throwOnError: true });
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

/** A piece of a drawn line: math (with the original LaTeX, for pointing), or the gap of a «din tur» line. */
export type Piece =
  | { kind: "math"; latex: string; source: string; pointable: boolean }
  | { kind: "gap" };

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
  const spans = marks.filter((m) => m.start !== undefined && m.end !== undefined) as (BoardMark & { start: number; end: number })[];
  const crossed = usable.some((t) => spans.some((m) => m.start < t.end && m.end > t.at));

  const whole = (): Piece[] => {
    const gap = usable.find((t) => t.kind === "gap");
    if (!gap || crossed) return [{ kind: "math", latex: marked(latex, marks), source: latex, pointable: true }];
    // The line around its gap.
    const before = latex.slice(0, gap.at);
    const after = latex.slice(gap.end);
    const parts: Piece[] = [];
    if (before.trim()) parts.push({ kind: "math", latex: marked(before, spans.filter((m) => m.end <= gap.at)), source: before, pointable: true });
    parts.push({ kind: "gap" });
    if (after.trim())
      parts.push({ kind: "math", latex: marked(after, spans.filter((m) => m.start >= gap.end), gap.end), source: after, pointable: true });
    return parts.every((p) => p.kind === "gap" || renders(p.latex)) ? parts : [{ kind: "math", latex: marked(latex, marks), source: latex, pointable: true }];
  };

  if (!usable.length || crossed) return whole();

  const pieces: Piece[] = [];
  let last = 0;
  const text = (from: number, to: number) => {
    const source = latex.slice(from, to);
    if (!source.trim()) return;
    pieces.push({ kind: "math", latex: marked(source, spans.filter((m) => m.start >= from && m.end <= to), from), source: source.trim(), pointable: true });
  };
  for (const t of usable) {
    text(last, t.at);
    if (t.kind === "gap") pieces.push({ kind: "gap" });
    else pieces.push({ kind: "math", latex: latex.slice(t.at, t.end), source: latex.slice(t.at, t.end), pointable: false });
    last = t.end;
  }
  text(last, latex.length);
  return pieces.every((p) => p.kind === "gap" || renders(p.latex)) ? pieces : whole();
}

/** A line as plain text for the model and screen readers' labels: the LaTeX with the gap shown as «?». */
export const lineText = (latex: string) => latex.replace(/\\square(?![a-zA-Z])/g, "?");
