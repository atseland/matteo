import type { Phrase } from "@/lib/board/pointing/describe";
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
  /**
   * Marked points, with a label the student can point at. `open`: a hole in the graph, drawn as a ring; `on` is the
   * label of the curve that has it (graphs saved without it have the curve guessed, src/lib/graph-data.ts).
   */
  points: { label: string; x: number; y: number; open?: boolean; on?: string }[];
  /** Vertical or horizontal lines, e.g. asymptotes. */
  lines: { label: string; axis: "x" | "y"; value: number }[];
  /**
   * A table of values around what the graph is about, computed by the CAS when the graph was made: `values[curve][row]`
   * at `x[row]`, null where the curve is undefined. Graphs saved without it show a table read off the samples
   * (src/lib/graph-data.ts).
   */
  table?: { x: number[]; values: (number | null)[][] };
};

/** An NDLA video shown in the answer. Only videos the search found can be shown. */
export type Video = { kind: "video"; id: string; title: string; url: string; page: string };

/** A line on the board: standard LaTeX, with what the tutor says about it. */
export type BoardLine = {
  latex: string;
  /**
   * riktig: the CAS confirmed what the line claims. din_tur: the student's turn; a `\square` in the LaTeX is the gap
   * the student fills. A line is never marked wrong (the tutor's marker shows where to look); boards saved earlier may
   * still carry «feil», which counts as no status.
   */
  status?: "riktig" | "din_tur";
  /**
   * On a riktig line: the Giac equation the CAS confirmed, as it was checked (e.g. `diff(x^2,x) = 2*x`). That
   * equation, not the drawn LaTeX, is what was verified, so the badge shows it. A riktig line without it gets no badge.
   */
  check?: string;
  /** A short note beside the line. */
  note?: string;
};

/**
 * The tutor's yellow marker («tusj») over a part of a line: the characters `start`–`end` of its LaTeX (a balanced
 * sub-expression the server found), or the whole line when they are left out.
 */
export type BoardMark = { line: number; start?: number; end?: number; label: string };

/** A graph on the board, drawn as vis_graf draws it, with an optional marked x-interval («tusj» over it). */
export type BoardGraph = Figure & { band?: { from: number; to: number; label?: string } };

/**
 * The board (tavle): a panel beside the conversation where the tutor writes a calculation line by line, marks it, and
 * may draw a graph. The newest board in the conversation is the one shown; the student can point at any of it.
 */
export type Board = {
  kind: "board";
  id: string;
  title?: string;
  lines: BoardLine[];
  marks: BoardMark[];
  graph?: BoardGraph;
  /** Where the work stands, as the tutor counts it: step `n` of `of`. */
  step?: { n: number; of: number };
};

/**
 * What the student pointed at when asking. `open` marks a point that is a hole: its `y` is for the tutor, and is never
 * written to the student. `point` is a marked point's place in its graph's `points` (labels repeat), and `curve` tells
 * holes at the same x apart.
 */
export type Pointer =
  | { kind: "pointer"; target: "formula"; latex: string }
  /**
   * A point of a graph in an answer. `message` is the answer the graph is in (graph ids repeat in a long
   * conversation); `expression` is the curve's, for a spot on a curve, filled in by the server.
   */
  | { kind: "pointer"; target: "point"; figure: string; label: string; x: number; y: number; point?: number; open?: boolean; curve?: string; message?: string; expression?: string }
  /** A whole curve of a graph in an answer, by its name; `message` and `expression` as for a point. */
  | { kind: "pointer"; target: "curve"; figure: string; label: string; message?: string; expression?: string }
  /**
   * A line on the board, or the part of it at `start`–`end` (offsets into the line's LaTeX). `latex` is what is
   * pointed at; the server fills it in from the stored board, and the client's copy is only for showing.
   */
  | { kind: "pointer"; target: "board"; board: string; line: number; start?: number; end?: number; latex: string }
  /** A spot on the board's graph: a marked point, the curve, or anywhere in the plot. Resolved on the server too. */
  | { kind: "pointer"; target: "board-graph"; board: string; label: string; x: number; y: number; point?: number; open?: boolean; curve?: string };

/**
 * The student's answer in a gap on the board v2 (TAVLE_V2=1), as code checked it before the tutor answered: the
 * answer in Giac (what the tutor reads) and as LaTeX (what the student sees in the message), and the CAS's verdict.
 */
export type GapAnswerUi = {
  kind: "luke";
  gap: string;
  answer: string;
  latex: string;
  verdict: "ok" | "feil" | "uavklart";
  /** The answer closed the board's last open gap: the task is done. */
  closed?: boolean;
  /** Not the answer but a part of it (a term or a factor of the fasit): the tutor is told. */
  part?: boolean;
  /**
   * The task's answer given right at a «Neste» stop: the tutor's steps queued behind it (these versions) were taken
   * away, and their sentences aren't shown.
   */
  dropped?: { from: number; to: number };
};

/** What the student can take after a finished task on the board v2: a task like it, or one a step harder. */
export type PracticeChoice = "lignende" | "vanskeligere";

/** The buttons' labels, also the student's message when one is pressed. */
export const PRACTICE_LABELS: Record<PracticeChoice, string> = { lignende: "Prøv en lignende", vanskeligere: "Litt vanskeligere" };

/**
 * «Prøv en lignende» after a finished task (board v2), kept with the tutor's answer to the right answer: the template
 * code found on the board and its level, and the choices. `id` names this offer: only the offer on the latest answer
 * can be taken.
 */
export type PracticeOfferUi = {
  kind: "ovelse";
  id: string;
  template: string;
  level: number;
  options: PracticeChoice[];
  /** The board's version the offer was made for: once the board has moved on, it no longer holds. */
  version: number;
};

/**
 * A practice task code put on the board (board v2), kept with the student's «Prøv en lignende»: the template, its
 * level, the variant (so it isn't given twice in a conversation), and what the tutor reads (`block`).
 */
export type PracticeTaskUi = { kind: "oving"; template: string; level: number; key: string; task: string; block: string };

/**
 * Where each sentence of an answer beside the board v2 starts in the answer's text (`at`, in UTF-16 units), and the
 * version of the board step it goes with (null: before the first step): the chat shows each as the board shows its
 * step, and colours its maths by that step's roles.
 */
export type SentencesUi = { kind: "setninger"; segments: Sentence[] };
export type Sentence = { at: number; version: number | null };

/**
 * Persisted with a message (messages.ui). Figures, videos and boards sit in the text as [[figur:id]], [[video:id]]
 * and [[tavle:id]].
 */
export type MessageUi =
  | Figure
  | Video
  | Board
  | Pointer
  | GapAnswerUi
  | SentencesUi
  | BoardPointingUi
  | ReadingUi
  | PracticeOfferUi
  | PracticeTaskUi;

/**
 * What the student pointed at on the board v2, as the server resolved it against the stored board: «Peker på …» for
 * the student's message (`phrase`), the targets' paths (lit on the board), and what the tutor reads (`block`).
 */
export type BoardPointingUi = { kind: "peking"; phrase: Phrase; paths: string[]; block: string };

/** A highlight the tutor asks for: a formula already in the conversation, or a graph (and a point on it). Not stored. */
export type Highlight = { target: "formula"; latex: string } | { target: "figure"; figure: string; point?: string };

const MARKER_KIND = { figure: "figur", video: "video", board: "tavle" } as const;

/** The marker that places a figure, a video or a mention of the board in the answer text. */
export const marker = (item: Figure | Video | Board) => `[[${MARKER_KIND[item.kind]}:${item.id}]]`;
export const MARKER = /\[\[(figur|video|tavle):([a-z0-9-]+)\]\]/g;

/** LaTeX compared without spacing, so "f'(x) = 2x" and "f'(x)=2x" are the same formula. */
export const formulaKey = (latex: string) => latex.replace(/\s+/g, "").replace(/\\[,;!: ]/g, "");

/** The tag around what the student pointed at, in the message the model reads. */
export const POINTER_TAG = "peking";

/**
 * What the student pointed at as the model reads it after the student's message: structured data in a block of its
 * own, not prose, so content from the board or the conversation can't read as something the student or the app said.
 * The JSON has no < or > (they are escaped), so nothing in it can close the block.
 */
export function describePointer(p: Pointer): string {
  const data =
    p.target === "formula"
      ? { target: "formula", latex: p.latex }
      : p.target === "point"
        ? { target: "graph-point", graph: p.figure, label: p.label, x: p.x, y: p.y, expression: p.expression }
        : p.target === "curve"
          ? { target: "graph-curve", graph: p.figure, label: p.label, expression: p.expression }
          : p.target === "board"
            ? { target: p.start !== undefined ? "board-line-part" : "board-line", board: p.board, line: p.line, latex: p.latex }
            : { target: "board-graph", board: p.board, label: p.label, x: p.x, y: p.y };
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return `<${POINTER_TAG}>${json}</${POINTER_TAG}>`;
}

/**
 * The student approved the reading of a photo of their work on the board v2 (as read, or corrected): which field,
 * whether they changed it, and what the tutor reads (the lines, code's checks and the candidate errors).
 */
/**
 * The student approved the reading of a photo (board v2): whether they corrected it, and the data code made about the
 * approved lines, which the tutor reads with the message (only maths code parsed; never text from the photo).
 */
export type ReadingUi = { kind: "avlesning"; field: string; corrected: boolean; block: string };
