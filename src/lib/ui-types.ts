/**
 * What the tutor's tools show on the page, and what the student points at. The code owns the page: the model picks
 * from a closed list of actions (src/lib/ai/tools/page.ts), the server checks and fills them in, and these shapes are
 * what the browser draws. After the teacher's decision (2026-12-02): answer an error by pointing and showing, and let
 * the student point at a formula or a graph to ask about it.
 */

/** A graph the tutor drew. The points are computed by the CAS on the server; the browser only draws them. */
export type Figure = {
  kind: "figure";
  id: string;
  title?: string;
  x: [number, number];
  y: [number, number];
  /** One curve per function; a curve is broken where the function is undefined or leaves the view. */
  curves: { label: string; expression: string; segments: [number, number][][] }[];
  /** Marked points, with a label the student can point at. `open`: a hole in the graph, drawn as a ring. */
  points: { label: string; x: number; y: number; open?: boolean }[];
  /** Vertical or horizontal lines, e.g. asymptotes. */
  lines: { label: string; axis: "x" | "y"; value: number }[];
};

/** An NDLA video shown in the answer. Only videos the search found can be shown. */
export type Video = { kind: "video"; id: string; title: string; url: string; page: string };

/** What the student pointed at when asking. */
export type Pointer =
  | { kind: "pointer"; target: "formula"; latex: string }
  | { kind: "pointer"; target: "point"; figure: string; label: string; x: number; y: number };

/** Persisted with a message (messages.ui). Figures and videos sit in the text as [[figur:id]] and [[video:id]]. */
export type MessageUi = Figure | Video | Pointer;

/** A highlight the tutor asks for: a formula already in the conversation, or a graph (and a point on it). Not stored. */
export type Highlight = { target: "formula"; latex: string } | { target: "figure"; figure: string; point?: string };

/** The marker that places a figure or video in the answer text. */
export const marker = (item: Figure | Video) => `[[${item.kind === "figure" ? "figur" : "video"}:${item.id}]]`;
export const MARKER = /\[\[(figur|video):([a-z0-9-]+)\]\]/g;

/** LaTeX compared without spacing, so "f'(x) = 2x" and "f'(x)=2x" are the same formula. */
export const formulaKey = (latex: string) => latex.replace(/\s+/g, "").replace(/\\[,;!: ]/g, "");

/** How a pointer reads to the model, appended to the student's message. */
export function describePointer(p: Pointer): string {
  return p.target === "formula"
    ? `(Eleven peker på denne formelen i samtalen: $$${p.latex}$$)`
    : `(Eleven peker på punktet «${p.label}» (${p.x}, ${p.y}) på grafen ${p.figure}.)`;
}
