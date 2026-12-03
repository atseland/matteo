/**
 * The tutor's tools, offered to the model in every answer (src/lib/ai/tutor-turn.ts).
 *
 * - cas: the CAS (Giac), for checking every calculation (src/lib/ai/cas-tool.ts).
 * - fagstoff, begrep, ovingsoppgaver, fasit: the knowledge graph. More content, a concept with what it builds on and
 *   its typical errors, practice tasks, and the worked solution of a task, for the tutor's eyes only.
 * - vis_graf, pek, vis_video, tavle: actions on the page. The code owns the page and the model picks from this closed list
 *   (the Bjort model from campus). Every argument is checked here before anything reaches the student.
 */
import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { describeError } from "@/lib/chat-log";
import { query, withQueryDeadline } from "@/lib/query-deadline";
import { formatConcepts, formatUnits, unitTitle } from "@/lib/rag/context";
import {
  describeConcepts,
  retrieve,
  videosFor,
  type RetrievedUnit,
  type RetrievedVideo,
} from "@/lib/rag/retrieve";
import type { SolutionCheck } from "@/lib/kg/build";
import { formulaKey, type Board, type Figure, type Highlight, type Video } from "@/lib/ui-types";
import { CAS_TOOL, CAS_TOOL_NAME, MAX_CAS_CALLS, runCasTool } from "../cas-tool";
import { BOARD_TOOL, buildBoard } from "./board";
import { buildFigure, type CasBudget } from "./graph";

/** What the tools can see and do during one answer. */
export type TurnContext = {
  subject: string;
  /** Text of the conversation so far, the answer being written included; `pek` may only point at what is there. */
  conversationText: () => string;
  /** The answer being written, so far: text and markers for what the tools placed. */
  answerText: () => string;
  /** Figures already in the conversation, by id. */
  figures: Map<string, Figure>;
  /** Videos the tutor may show: those retrieval found for this question, and those its tools find. */
  videos: Map<string, RetrievedVideo>;
  /** Put a figure, a video or the board into the answer, where the model is in its text (the board shows beside it). */
  place: (item: Figure | Video | Board) => void;
  highlight: (h: Highlight) => void;
  /** Graphs drawn in this answer so far. */
  drawn: number;
  /**
   * CAS calls the graphs and the board of this answer have made. They share the answer's budget with the cas tool
   * (MAX_CAS_CALLS).
   */
  graphCasCalls?: number;
  /** Lines the board's CAS checks confirmed or refuted in this answer: counted in the answer's «sjekket med CAS». */
  boardChecks?: number;
  /** Boards written in this answer so far. */
  boards?: number;
  /** Aborts when the answer is stopped or runs out of time: no new paid search or CAS call starts after it. */
  signal?: AbortSignal;
  /** When the answer must be done, as a `performance.now()` time: database queries of the tools stop by then. */
  deadline?: number;
};

const MAX_FIGURES = 4;

/** Whether the model has written anything to the student in this answer, apart from what the tools placed. */
const written = (ctx: TurnContext) => ctx.answerText().replace(/\[\[[^\]]*\]\]/g, "").trim().length >= 80;

/**
 * Said in a video's or graph's result when the model shows it before it has written a word to the student. Opus 5.5
 * sometimes wrote its explanation in its thinking, showed a video and closed with one sentence, as if the student had
 * read it (tutor eval, t17). A rule in the prompt didn't stop it; this note made it write the explanation in 3 of 5
 * such answers. Refusing the video until there was text did no better, and made it tell the student the video failed.
 */
function nothingWritten(ctx: TurnContext): string {
  return !written(ctx)
    ? " Du har ikke skrevet noe til eleven i dette svaret ennå, og det du tenker, ser ikke eleven. Skriv forklaringen nå; dette kommer i tillegg til den."
    : "";
}

type Args = Record<string, unknown>;
type Run = (args: Args, ctx: TurnContext, casCallsSoFar: number) => Promise<string>;

/** A tool's result as an error the model should correct. */
class ToolError extends Error {}

const str = (args: Args, key: string, max = 300): string => {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`«${key}» mangler.`);
  return v.trim().slice(0, max);
};
const num = (args: Args, key: string): number => {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolError(`«${key}» må være et tall.`);
  return v;
};

type Schema = { type?: string; properties?: Record<string, Schema>; items?: Schema };

/**
 * The arguments as the schema types them. Some models (Claude Opus among them) now and then send a list, an object or a
 * number as JSON text, e.g. "x_min": "-2"; read those rather than fail the call. Nested values are read the same way.
 */
export function readArguments(value: Args, schema: object): Args {
  const read = (v: unknown, s: Schema | undefined): unknown => {
    if (!s) return v;
    if (typeof v === "string" && s.type && s.type !== "string") {
      try {
        v = JSON.parse(v);
      } catch {
        return v;
      }
    }
    if (s.type === "array" && Array.isArray(v)) return v.map((item) => read(item, s.items));
    if (s.type === "object" && v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, read(x, s.properties?.[k])]));
    return v;
  };
  return read(value, schema as Schema) as Args;
}

const ROLE_FILTER: Record<string, string[]> = { oppgave: ["exercise"], eksamen: ["exam"], begge: ["exercise", "exam"] };

/** A concept by id or by what a student or textbook calls it, typo-tolerant. */
async function findConcept(name: string, subject: string): Promise<string | null> {
  const row = await query<{ id: string; score: number }>(
    `SELECT n.id, max(similarity(name, fold_text($1))) AS score
     FROM kg_nodes n, unnest(string_to_array(n.names, ' | ')) AS name
     WHERE n.subject = $2 AND n.kind <> 'topic'
     GROUP BY n.id ORDER BY bool_or(n.id = $1) DESC, score DESC LIMIT 1`,
    [name, subject]
  );
  return row[0] && (row[0].id === name || row[0].score >= 0.4) ? row[0].id : null;
}

type UnitRow = {
  id: string;
  doc_id: string;
  doc_title: string;
  headings: string[];
  role: RetrievedUnit["role"];
  focus: string;
  context: string;
  source_url: string | null;
  videos: RetrievedUnit["videos"];
  exam: RetrievedUnit["exam"];
};
const toUnit = (r: UnitRow): RetrievedUnit => ({
  id: r.id,
  docId: r.doc_id,
  docTitle: r.doc_title,
  headings: r.headings,
  role: r.role,
  focus: r.focus,
  context: r.context,
  sourceUrl: r.source_url,
  videos: r.videos,
  exam: r.exam,
  targets: [],
  score: 0,
});
const UNIT_COLUMNS = "u.id, u.doc_id, u.doc_title, u.headings, u.role, u.focus, u.context, u.source_url, u.videos, u.exam";

function allowVideos(ctx: TurnContext, videos: RetrievedVideo[]): string {
  for (const v of videos) ctx.videos.set(v.url, v);
  return videos.length ? `\n\nVIDEOER (kan vises med vis_video):\n${videos.map((v) => `- ${v.title} (fra «${v.page}»): ${v.url}`).join("\n")}` : "";
}

/** The answer's CAS budget for a tool's own CAS calls (graphs, board checks), shared with the cas tool. */
function casBudget(ctx: TurnContext, casCallsSoFar: number): CasBudget {
  return {
    signal: ctx.signal,
    take() {
      if (ctx.signal?.aborted || casCallsSoFar + (ctx.graphCasCalls ?? 0) >= MAX_CAS_CALLS) return false;
      ctx.graphCasCalls = (ctx.graphCasCalls ?? 0) + 1;
      return true;
    },
  };
}

const MAX_BOARDS = 3;

const TOOLS: { tool: Tool; run: Run }[] = [
  {
    tool: {
      name: "fagstoff",
      description:
        "Search the R1 course material (NDLA theory, examples, exercises and exams) for something the context you were given doesn't cover. Returns the best units and the concepts they are about.",
      parameters: {
        type: "object",
        properties: { sporsmal: { type: "string", description: "What to look for, in Norwegian, e.g. «hvordan finne skrå asymptote»." } },
        required: ["sporsmal"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const { units, concepts, videos } = await retrieve(str(args, "sporsmal"), { subject: ctx.subject, limit: 4, signal: ctx.signal });
      if (!units.length) return "Fant ikke noe fagstoff om dette.";
      return [concepts.length ? `BEGREPER:\n${formatConcepts(concepts)}` : "", `FAGSTOFF:\n${formatUnits(units)}`]
        .filter(Boolean)
        .join("\n\n") + allowVideos(ctx, videos);
    },
  },
  {
    tool: {
      name: "begrep",
      description:
        "Look up one concept, rule or method in the R1 concept graph: what it means, its anchor (the meaning to trace everything back to), the distinction to guard, what it builds on (check these, nearest first, when a student is stuck), the typical errors about it, and where it is explained.",
      parameters: {
        type: "object",
        properties: { navn: { type: "string", description: "The concept's name, e.g. «kjerneregelen», «vendepunkt», «skalarprodukt»." } },
        required: ["navn"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const name = str(args, "navn", 100);
      const id = await findConcept(name, ctx.subject);
      if (!id) return `Fant ikke noe begrep som heter «${name}». Prøv et annet navn, eller bruk fagstoff.`;
      const [concepts, explained] = await Promise.all([
        describeConcepts([id], ctx.subject),
        query<UnitRow>(
          `SELECT ${UNIT_COLUMNS} FROM content_units u JOIN unit_nodes un ON un.unit_id = u.id
           WHERE un.node_id = $1 AND un.relation = 'target' AND u.searchable AND u.role IN ('explains', 'example')
           ORDER BY (u.role = 'explains') DESC, length(u.context) DESC LIMIT 2`,
          [id]
        ),
      ]);
      const units = explained.map(toUnit);
      return [`BEGREP:\n${formatConcepts(concepts)}`, units.length ? `FORKLART HER:\n${formatUnits(units)}` : ""]
        .filter(Boolean)
        .join("\n\n") + allowVideos(ctx, await videosFor(units));
    },
  },
  {
    tool: {
      name: "ovingsoppgaver",
      description:
        "Find practice tasks for a concept: NDLA exercises or LK20 exam tasks. Suggest them to the student to practise on; don't solve them for the student.",
      parameters: {
        type: "object",
        properties: {
          begrep: { type: "string", description: "The concept, e.g. «produktregelen»." },
          type: { type: "string", enum: ["oppgave", "eksamen", "begge"], description: "NDLA exercises, exam tasks, or both. Default both." },
          antall: { type: "integer", minimum: 1, maximum: 5, description: "How many. Default 3." },
          utelat: { type: "array", items: { type: "string" }, description: "Ids of tasks to leave out, e.g. those already suggested." },
        },
        required: ["begrep"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const name = str(args, "begrep", 100);
      const id = await findConcept(name, ctx.subject);
      if (!id) return `Fant ikke noe begrep som heter «${name}».`;
      const roles = ROLE_FILTER[typeof args.type === "string" ? args.type : "begge"] ?? ROLE_FILTER.begge;
      const count = typeof args.antall === "number" ? Math.min(5, Math.max(1, Math.round(args.antall))) : 3;
      const skip = Array.isArray(args.utelat) ? args.utelat.filter((x): x is string => typeof x === "string") : [];
      const rows = await query<UnitRow>(
        `SELECT ${UNIT_COLUMNS} FROM content_units u JOIN unit_nodes un ON un.unit_id = u.id
         WHERE un.node_id = $1 AND un.relation = 'target' AND u.searchable AND u.role = ANY($2) AND NOT (u.id = ANY($3))
         ORDER BY un.approved DESC, random() LIMIT $4`,
        [id, roles, skip, count]
      );
      if (!rows.length) return `Fant ingen ${roles.includes("exam") && roles.length === 1 ? "eksamensoppgaver" : "oppgaver"} om dette begrepet.`;
      return `ØVINGSOPPGAVER (foreslå dem, løs dem ikke):\n${formatUnits(rows.map(toUnit))}`;
    },
  },
  {
    tool: {
      name: "fasit",
      description:
        "The worked solution of a task (by its id from the context), with the result of checking it with the CAS. ONLY for you: use it to see where the student's work goes off course. Never show it, quote it or give the final answer before the student has given their own.",
      parameters: {
        type: "object",
        properties: { oppgave: { type: "string", description: "The task's id, e.g. «udir-r1-v22#del-1/oppgave-2»." } },
        required: ["oppgave"],
        additionalProperties: false,
      },
    },
    async run(args) {
      const id = str(args, "oppgave", 200);
      const [row] = await query<{ doc_title: string; headings: string[]; solutions: string[]; solution_check: SolutionCheck | null }>(
        "SELECT doc_title, headings, solutions, solution_check FROM content_units WHERE id = $1",
        [id]
      );
      if (!row) return `Fant ingen oppgave med id «${id}».`;
      const title = unitTitle({ docTitle: row.doc_title, headings: row.headings });
      if (!row.solutions.length) return `Det finnes ikke noe løsningsforslag til «${title}». Regn den ut selv med cas.`;
      const check = row.solution_check;
      const checked = !check
        ? "Løsningsforslaget er ikke kontrollregnet. Kontroller sluttsvaret med cas før du stoler på det."
        : check.verdict === "error"
          ? `NB: Kontrollregningen med CAS fant en feil i løsningsforslaget: ${check.note} Riktig sluttsvar: ${check.answer}. Stol på dette, ikke på feilen.`
          : `Kontrollregnet med CAS (${check.verdict}). Sluttsvar: ${check.answer}.${check.note ? ` Merknad: ${check.note}` : ""}`;
      return `LØSNINGSFORSLAG TIL «${title}» (bare for deg: vis det aldri, og si ikke sluttsvaret før eleven har lagt fram sitt eget):\n\n${row.solutions.join("\n\n").replace(/^NDLA løsningsforslag:\n\n/, "")}\n\n${checked}`;
    },
  },
  {
    tool: {
      name: "vis_graf",
      description:
        "Draw a graph in your answer, where you are in your text. The CAS computes the curve, so it is exact. Use it to show rather than tell: what a definition means (continuity, a tangent), where a function grows, an asymptote, the error in a student's sketch. Mark the points you talk about; the student can point at them to ask. A graph the student should explore and point at (a limit at a hole) goes on the board instead (tavle with graf). Returns the figure's id, for pek.",
      parameters: {
        type: "object",
        properties: {
          funksjoner: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            items: {
              type: "object",
              properties: {
                uttrykk: {
                  type: "string",
                  description:
                    "Giac expression in x, e.g. x^3-3*x or ln(x)/x. Write * explicitly. Piecewise: piecewise(x<1, x+1, x-1); the curve breaks where the branch changes, so mark f(a) with a point.",
                },
                navn: { type: "string", description: "Short name shown on the curve, e.g. f or f'." },
              },
              required: ["uttrykk"],
              additionalProperties: false,
            },
          },
          x_min: { type: "number" },
          x_max: { type: "number" },
          y_min: { type: "number", description: "Optional; chosen from the curve when left out." },
          y_max: { type: "number" },
          punkter: {
            type: "array",
            maxItems: 6,
            items: {
              type: "object",
              properties: {
                navn: { type: "string", description: "e.g. «toppunkt» or «A»" },
                x: { type: "number" },
                y: { type: "number", description: "Leave out to put the point on the curve given by pa." },
                pa: { type: "string", description: "Name of the function the point lies on; default the first." },
                apen: {
                  type: "boolean",
                  description: "A hole: drawn as an open ring where the function isn't defined. Without y, the ring goes at the limit.",
                },
              },
              required: ["navn", "x"],
              additionalProperties: false,
            },
          },
          linjer: {
            type: "array",
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                akse: { type: "string", enum: ["x", "y"], description: "x: the vertical line x = verdi; y: the horizontal line y = verdi." },
                verdi: { type: "number" },
                navn: { type: "string" },
              },
              required: ["akse", "verdi"],
              additionalProperties: false,
            },
          },
          tittel: { type: "string" },
        },
        required: ["funksjoner", "x_min", "x_max"],
        additionalProperties: false,
      },
    },
    async run(args, ctx, casCallsSoFar) {
      if (ctx.drawn >= MAX_FIGURES) throw new ToolError("Du har tegnet nok grafer i dette svaret. Bruk pek på en som finnes.");
      const functions = Array.isArray(args.funksjoner) ? (args.funksjoner as Args[]) : [];
      if (!functions.length || functions.length > 3) throw new ToolError("Gi én til tre funksjoner.");
      const id = `g${ctx.figures.size + 1}`;
      // The graph's CAS calls come out of the same budget as the model's own cas calls.
      const budget = casBudget(ctx, casCallsSoFar);
      const yMin = typeof args.y_min === "number" ? args.y_min : undefined;
      const yMax = typeof args.y_max === "number" ? args.y_max : undefined;
      const figure = await buildFigure(id, {
        functions: functions.map((f) => ({ expression: str(f, "uttrykk", 200), label: typeof f.navn === "string" ? f.navn.slice(0, 12) : undefined })),
        x: [num(args, "x_min"), num(args, "x_max")],
        y: yMin !== undefined && yMax !== undefined ? [yMin, yMax] : undefined,
        points: (Array.isArray(args.punkter) ? (args.punkter as Args[]) : []).slice(0, 6).map((p) => ({
          label: str(p, "navn", 30),
          x: num(p, "x"),
          y: typeof p.y === "number" ? p.y : undefined,
          on: typeof p.pa === "string" ? p.pa : undefined,
          open: p.apen === true,
        })),
        lines: (Array.isArray(args.linjer) ? (args.linjer as Args[]) : []).slice(0, 4).map((l) => ({
          axis: l.akse === "y" ? "y" : "x",
          value: num(l, "verdi"),
          label: typeof l.navn === "string" ? l.navn.slice(0, 30) : undefined,
        })),
        title: typeof args.tittel === "string" ? args.tittel.slice(0, 80) : undefined,
      }, budget);
      if (typeof figure === "string") throw new ToolError(figure);
      ctx.figures.set(id, figure);
      ctx.drawn++;
      ctx.place(figure);
      const points = figure.points.map((p) => `${p.label} (${p.x}, ${p.y})`).join(", ");
      return `Grafen ${id} vises nå for eleven (x fra ${figure.x[0]} til ${figure.x[1]}, y fra ${figure.y[0]} til ${figure.y[1]})${points ? `, med punktene ${points}` : ""}. Den står allerede i svaret ditt der du kalte verktøyet, så ikke skriv noen markør, lenke eller plassholder for den. Skriv videre om den; du kan peke på den med pek.${nothingWritten(ctx)}`;
    },
  },
  {
    tool: {
      name: "pek",
      description:
        "Highlight something the student can already see: a formula in the conversation (give its LaTeX exactly as it was written), or a graph (by id), optionally one of its marked points. Use it to point at the step where a student's work goes wrong, or the place on a graph you are explaining, instead of describing where it is.",
      parameters: {
        type: "object",
        properties: {
          formel: {
            type: "string",
            description: "LaTeX of a formula ($…$ or $$…$$) already in the conversation. Math in plain text can't be pointed at; write it as a formula first.",
          },
          figur: { type: "string", description: "Id of a graph, e.g. g1." },
          punkt: { type: "string", description: "Name of a marked point on that graph." },
        },
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      if (typeof args.formel === "string" && args.formel.trim()) {
        const latex = args.formel.trim().replace(/^\$+|\$+$/g, "");
        // Formulas ($$…$$ and $…$) are elements on the page that can light up; plain text is not.
        const shown = [...ctx.conversationText().matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g)].map((m) => formulaKey(m[1] ?? m[2]));
        if (!shown.some((d) => d.includes(formulaKey(latex))))
          throw new ToolError(
            "Den formelen står ikke som formel ($…$ eller $$…$$) i samtalen, så den kan ikke lyse opp. Skriv den som formel først, og pek så på den."
          );
        ctx.highlight({ target: "formula", latex });
        return "Formelen lyser opp for eleven.";
      }
      const id = typeof args.figur === "string" ? args.figur.trim() : "";
      const figure = ctx.figures.get(id);
      if (!figure) throw new ToolError(`Fant ingen graf «${id}». Grafene i samtalen: ${[...ctx.figures.keys()].join(", ") || "ingen"}.`);
      const point = typeof args.punkt === "string" ? args.punkt.trim() : undefined;
      if (point && !figure.points.some((p) => p.label === point))
        throw new ToolError(`Grafen ${id} har ikke noe punkt «${point}». Punktene: ${figure.points.map((p) => p.label).join(", ") || "ingen"}.`);
      ctx.highlight({ target: "figure", figure: id, ...(point ? { point } : {}) });
      return point ? `Punktet ${point} på grafen ${id} lyser opp.` : `Grafen ${id} lyser opp.`;
    },
  },
  {
    tool: {
      name: "vis_video",
      description:
        "Show an NDLA video in your answer, where you are in your text. Only videos listed under VIDEOER in your context or in a tool result can be shown. Use it when a worked example on video will help more than more text.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "The video's URL, exactly as listed." } },
        required: ["url"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const url = str(args, "url", 300);
      const video = ctx.videos.get(url);
      if (!video) throw new ToolError("Den videoen står ikke på listen over videoer du kan vise.");
      ctx.place({ kind: "video", id: `v${[...ctx.videos.keys()].indexOf(url) + 1}`, title: video.title, url, page: video.page });
      return `Videoen «${video.title}» står nå i svaret ditt der du kalte verktøyet. Ikke skriv lenken eller noen markør for den.${nothingWritten(ctx)}`;
    },
  },
  {
    tool: BOARD_TOOL,
    async run(args, ctx, casCallsSoFar) {
      if ((ctx.boards ?? 0) >= MAX_BOARDS) throw new ToolError("Du har skrevet nok på tavla i dette svaret. Skriv forklaringen.");
      if (args.graf && ctx.drawn >= MAX_FIGURES) throw new ToolError("Du har tegnet nok grafer i dette svaret. Skriv tavla uten graf.");
      const result = await buildBoard(args, casBudget(ctx, casCallsSoFar));
      if ("error" in result) throw new ToolError(result.error);
      ctx.boards = (ctx.boards ?? 0) + 1;
      ctx.boardChecks = (ctx.boardChecks ?? 0) + result.checks;
      if (result.board.graph) ctx.drawn++;
      ctx.place(result.board);
      return `${result.summary}${nothingWritten(ctx)}`;
    },
  },
];

export const TUTOR_TOOLS: Tool[] = [CAS_TOOL, ...TOOLS.map((t) => t.tool)];

/** Run one tool call. CAS calls are counted against their own limit (`casCallsSoFar`). */
export async function runTutorTool(call: ToolCall, ctx: TurnContext, casCallsSoFar: number): Promise<ToolResultMessage> {
  const started = performance.now();
  const reply = (text: string, isError: boolean): ToolResultMessage => ({
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
    durationMs: Math.round(performance.now() - started),
  });
  // The answer was stopped or ran out of time: nothing new is started (no paid search, no CAS call).
  if (ctx.signal?.aborted || (ctx.deadline !== undefined && performance.now() >= ctx.deadline)) {
    return reply("The answer was stopped. Do not call more tools.", true);
  }
  if (call.name === CAS_TOOL_NAME) return runCasTool(call, casCallsSoFar + (ctx.graphCasCalls ?? 0), ctx.signal);
  const tool = TOOLS.find((t) => t.tool.name === call.name);
  if (!tool) return reply(`Unknown tool "${call.name}".`, true);
  if (call.argumentsError || typeof call.arguments !== "object" || call.arguments === null)
    return reply("The arguments must be a JSON object matching the tool's parameters.", true);
  try {
    const args = readArguments(call.arguments as Args, tool.tool.parameters);
    return reply(await withQueryDeadline(ctx.deadline, () => tool.run(args, ctx, casCallsSoFar)), false);
  } catch (error) {
    if (error instanceof ToolError) return reply(error.message, true);
    if (ctx.signal?.aborted) return reply("The answer was stopped. Do not call more tools.", true);
    console.error(`[tool ${call.name}] failed: ${describeError(error)}`);
    return reply("Verktøyet feilet. Svar uten det.", true);
  }
}
