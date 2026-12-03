/**
 * The board (`tavle`): a panel beside the conversation where the tutor writes a calculation line by line, marks the
 * lines it has checked as right, puts its yellow marker («tusj») over the part that matters, leaves the next line to
 * the student with a gap to fill, and may draw a graph. The newest board in the conversation is the one shown.
 *
 * Everything is checked here before it reaches the student: every line must be LaTeX KaTeX can draw, a marked part
 * must be a whole sub-expression of its line, a line marked «riktig» must say what it claims as an equation the CAS
 * confirms (`kontroll`), and a line marked «feil» must carry one the CAS shows does not hold, so the task or a step the
 * tutor writes can't be marked wrong by mistake. A graph that is only a straight line with nothing marked on it is
 * refused as filler. The line itself is always drawn from the model's LaTeX, so marks and pointers keep
 * meaning what the model wrote; what the CAS confirmed is the `kontroll` equation, stored with the line and shown with
 * its badge («Sjekket med CAS: …»), so a line that doesn't match its check is visible rather than hidden. Neither the
 * badge nor the tool result claims more than that. Model text is cleaned of NUL and half characters first. The graph
 * is computed by the CAS like vis_graf's.
 */
import { randomBytes } from "node:crypto";
import type { Tool } from "@earendil-works/pi-ai";
import { z } from "zod";
import { findPart, lineProblem, PLOT_SPOT } from "@/lib/board";
import { storable } from "@/lib/validation";
import { casEval } from "@/lib/cas/giac";
import type { Board, BoardMark } from "@/lib/ui-types";
import { buildFigure, type CasBudget } from "./graph";

const MAX_LINES = 12;
/** Deadline for one check, the wait in the CAS queue included. */
const CHECK_TIMEOUT_MS = 6_000;

const lineSchema = z.object({
  latex: z
    .string()
    .min(1)
    .max(300)
    .describe(
      "The line in standard LaTeX, without $. Copy a student's line as they wrote it, errors included. In a din_tur line, \\square is the gap the student fills."
    ),
  status: z
    .enum(["riktig", "feil", "din_tur"])
    .optional()
    .describe(
      "Only for a line you have checked, or the student's line to fill. riktig: kontroll holds. feil: kontroll shows the claim does NOT hold (e.g. the student's wrong derivative). din_tur: the line the student works on now, with \\square. Leave status out for the task, a restatement and every step you write yourself."
    ),
  kontroll: z
    .string()
    .max(300)
    .optional()
    .describe(
      "Required for riktig and feil: what the line claims, as a Giac equation that should hold for every x (an identity, a derivative, a calculation), written as the line reads, e.g. diff(x^2,x)=2*x or x^2-5*x+6=(x-2)*(x-3). Not an equation to solve such as exp(2*x)=5. The CAS checks only this equation, and the student sees it beside the «Riktig» badge («Sjekket med CAS: …»), so it must say exactly what the line says."
    ),
  notat: z.string().max(80).optional().describe("A few words beside the line, e.g. «fra bildet ditt»."),
});

const markSchema = z.object({
  linje: z.number().int().min(1).max(MAX_LINES).describe("Line number, from 1."),
  utsnitt: z
    .string()
    .max(200)
    .optional()
    .describe("The part of the line to mark, as LaTeX exactly as in the line (a whole sub-expression, e.g. uv'). Leave out to mark the whole line."),
  tekst: z.string().min(1).max(80).describe("A short label next to the mark, e.g. «Se her: dette leddet mangler i linje 5»."),
});

const graphSchema = z.object({
  funksjoner: z
    .array(
      z.object({
        uttrykk: z.string().min(1).max(200).describe("Giac expression in x, e.g. (x^2-4)/(x-2). Write * explicitly."),
        navn: z.string().max(12).optional().describe("Short name on the curve, e.g. f."),
      })
    )
    .min(1)
    .max(3),
  x_min: z.number(),
  x_max: z.number(),
  y_min: z.number().optional(),
  y_max: z.number().optional(),
  punkter: z
    .array(
      z.object({
        navn: z.string().min(1).max(30),
        x: z.number(),
        y: z.number().optional().describe("Leave out to put the point on the curve given by pa."),
        pa: z.string().max(12).optional(),
        apen: z.boolean().optional().describe("A hole: an open ring where the function isn't defined; without y it goes at the limit."),
      })
    )
    .max(6)
    .optional(),
  linjer: z
    .array(z.object({ akse: z.enum(["x", "y"]), verdi: z.number(), navn: z.string().max(30).optional() }))
    .max(4)
    .optional(),
  tusj: z
    .object({ fra: z.number(), til: z.number(), tekst: z.string().max(40).optional() })
    .optional()
    .describe("Your marker over an x-interval of the graph, e.g. around a hole, with a short label like «Se her»."),
});

export const boardSchema = z.object({
  tittel: z.string().max(80).optional().describe("What the board is about, e.g. «Oppgave 3: Deriver funksjonen»."),
  linjer: z.array(lineSchema).max(MAX_LINES).default([]),
  tusj: z.array(markSchema).max(4).optional(),
  graf: graphSchema
    .optional()
    .describe(
      "Only when the task is about a function's graph (a limit, a hole, zeros, extrema, the meaning of the derivative): the curve, drawn exactly by the CAS, with the points or the interval the student should look at. Never as decoration for a calculation such as solving an equation or differentiating; leave it out then."
    ),
  steg: z
    .object({ n: z.number().int().min(1).max(20), av: z.number().int().min(1).max(20) })
    .optional()
    .describe("Where the work stands: step n of av."),
});

const parameters = (() => {
  const { $schema, ...schema } = z.toJSONSchema(boardSchema, { io: "input" });
  void $schema;
  return schema;
})();

export const BOARD_TOOL: Tool = {
  name: "tavle",
  description:
    "Write on the board, a panel beside the conversation: a calculation line by line, with lines you have checked marked riktig, your yellow marker (tusj) over the part that matters, and the next line left to the student (din_tur, with a \\square gap). It can also hold a graph, only when the task is about a function's graph. Mark a line riktig or feil only after a kontroll; the task and the steps you write get no status. The student can point at any line or spot on it to ask. Each call replaces the board, so send all its lines; to correct a board, call again. Use it for a photo of the student's work, a calculation in several steps, or a graph to explore; not for short answers.",
  parameters,
};

/** A board's id: unique in the conversation, so a mention in an old answer never finds a newer board. */
export const newBoardId = () => `t-${randomBytes(4).toString("hex")}`;

/** A board, or why the model must try again. */
export type BoardResult = { board: Board; checks: number; summary: string } | { error: string };

/** The two sides of a Giac equation (one top-level `=`, not ==, <=, >= or :=). */
function sides(equation: string): [string, string] | null {
  let depth = 0;
  let at = -1;
  for (let i = 0; i < equation.length; i++) {
    const c = equation[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "=" && depth === 0 && !"=<>!:".includes(equation[i - 1] ?? "") && equation[i + 1] !== "=") {
      if (at !== -1) return null;
      at = i;
    }
  }
  if (at === -1) return null;
  const left = equation.slice(0, at).trim();
  const right = equation.slice(at + 1).trim();
  return left && right ? [left, right] : null;
}

/**
 * A curve with no shape to explore: a constant or a straight line, written with numbers, x at most once, + - * and
 * brackets (e.g. x, 2*x+1, 3). Division and powers are left alone, so 1/x or x^2 never count.
 */
export const isStraightLine = (expression: string) => /^[-+*.\d()x\s]*$/.test(expression) && (expression.match(/x/g) ?? []).length <= 1;

/** Zero, or a list of zeros: the CAS found the two sides equal. */
const isZero = (output: string) => /^\[?\s*0(\s*,\s*0)*\s*\]?$/.test(output.trim());

/**
 * Check, draw and assemble a board. `budget` is the answer's CAS budget, shared with the cas tool and the graphs.
 */
export async function buildBoard(raw: unknown, budget: CasBudget, id = newBoardId()): Promise<BoardResult> {
  const parsed = boardSchema.safeParse(storable(raw));
  if (!parsed.success) {
    return { error: `Ugyldig tavle: ${parsed.error.issues.map((i) => `${i.path.join(".") || "tavle"}: ${i.message}`).join("; ")}` };
  }
  const args = parsed.data;
  if (!args.linjer.length && !args.graf) return { error: "Tavla er tom: gi linjer, en graf eller begge." };

  const lines: Board["lines"] = [];
  let checks = 0;
  const checked: string[] = [];
  const refuted: string[] = [];
  for (const [i, l] of args.linjer.entries()) {
    const n = i + 1;
    const latex = l.latex.trim().replace(/^\$+|\$+$/g, "").trim();
    let check: string | undefined;
    const problem = lineProblem(latex);
    if (problem) return { error: `Linje ${n} ${problem}: ${latex}` };
    if (l.status === "riktig" && !l.kontroll) {
      return { error: `Linje ${n} er merket riktig uten kontroll. Gi kontroll: det linjen påstår, som en Giac-likning CAS kan sjekke (f.eks. diff(x^2,x)=2*x).` };
    }
    if (l.status === "feil" && !l.kontroll) {
      return {
        error: `Linje ${n} er merket feil uten kontroll. «feil» er bare for en påstand CAS viser at ikke stemmer, som elevens gale derivert. Er linjen oppgaven eller et steg du skriver selv, la status være.`,
      };
    }
    if (l.kontroll && (l.status === "riktig" || l.status === "feil")) {
      const pair = sides(l.kontroll);
      if (!pair) return { error: `Kontrollen for linje ${n} må være én likning med ett =, f.eks. diff(x^2,x)=2*x.` };
      if (budget.signal?.aborted || !budget.take()) {
        return { error: "Du har brukt opp CAS-budsjettet for dette svaret, så linjene kan ikke kontrolleres. Skriv tavla uten «riktig»-merker." };
      }
      checks++;
      const result = await casEval(`simplify((${pair[0]})-(${pair[1]}))`, CHECK_TIMEOUT_MS, budget.signal);
      if (!result.ok) return { error: `CAS kunne ikke regne ut kontrollen for linje ${n} (${l.kontroll}): ${result.message}` };
      const holds = isZero(result.output);
      if (l.status === "riktig" && !holds) {
        return { error: `CAS sier at linje ${n} ikke stemmer: venstre side minus høyre side er ${result.output.trim()}, ikke 0. Se på linjen igjen; merk den ikke riktig.` };
      }
      if (l.status === "feil" && holds) {
        return { error: `CAS sier at linje ${n} stemmer (forskjellen er 0), så den er ikke feil. Ta bort status på linjen.` };
      }
      if (l.status === "feil") refuted.push(`linje ${n}: ${pair[0]} ≠ ${pair[1]}`);
      if (l.status === "riktig") {
        // The badge carries the equation the CAS confirmed, as it was checked; the line is still the model's LaTeX.
        check = `${pair[0]} = ${pair[1]}`;
        checked.push(`linje ${n}: ${check}`);
      }
    }
    lines.push({
      latex,
      ...(l.status ? { status: l.status } : {}),
      ...(check ? { check } : {}),
      ...(l.notat?.trim() ? { note: l.notat.trim() } : {}),
    });
  }

  const marks: BoardMark[] = [];
  for (const m of args.tusj ?? []) {
    const line = lines[m.linje - 1];
    if (!line) return { error: `Tusjen peker på linje ${m.linje}, men tavla har ${lines.length} linjer.` };
    if (!m.utsnitt?.trim()) {
      marks.push({ line: m.linje, label: m.tekst.trim() });
      continue;
    }
    const found = findPart(line.latex, m.utsnitt);
    if (typeof found === "string") return { error: `Tusjen på linje ${m.linje}: ${found} («${m.utsnitt}» i ${line.latex}).` };
    if (line.status === "din_tur" && /\\square(?![a-zA-Z])/.test(line.latex.slice(found.start, found.end))) {
      return { error: `Tusjen på linje ${m.linje} dekker hullet (\\square), der eleven skriver. Tusj over noe eleven skal se på, eller bruk notat.` };
    }
    const overlaps = marks.some((o) => o.line === m.linje && o.start !== undefined && o.start < found.end && o.end! > found.start);
    if (overlaps) return { error: `To tusjer overlapper på linje ${m.linje}. Bruk én.` };
    marks.push({ line: m.linje, ...found, label: m.tekst.trim() });
  }

  let graph: Board["graph"];
  if (args.graf) {
    const g = args.graf;
    // These names are what the board calls a spot the student clicks in the plot or on a curve.
    const reserved = (g.punkter ?? []).find((p) => p.navn.trim() === PLOT_SPOT || /^kurven /.test(p.navn.trim()));
    if (reserved) return { error: `Punktet kan ikke hete «${reserved.navn.trim()}» på tavla. Gi det et annet navn, f.eks. A.` };
    // A straight line with no point or line marked on it shows nothing to explore: filler beside a calculation.
    if (g.funksjoner.every((f) => isStraightLine(f.uttrykk)) && !g.punkter?.length && !g.linjer?.length) {
      return {
        error:
          "Grafen er bare en rett linje uten punkter, så den viser ingenting å utforske. Tegn graf på tavla bare når oppgaven handler om grafen til en funksjon; ellers send tavla uten graf.",
      };
    }
    const figure = await buildFigure(
      `${id}-g`,
      {
        functions: g.funksjoner.map((f) => ({ expression: f.uttrykk.trim(), label: f.navn?.trim() || undefined })),
        x: [g.x_min, g.x_max],
        y: g.y_min !== undefined && g.y_max !== undefined ? [g.y_min, g.y_max] : undefined,
        points: (g.punkter ?? []).map((p) => ({ label: p.navn.trim(), x: p.x, y: p.y, on: p.pa, open: p.apen === true })),
        lines: (g.linjer ?? []).map((l) => ({ axis: l.akse, value: l.verdi, label: l.navn })),
      },
      budget
    );
    if (typeof figure === "string") return { error: figure };
    const band = g.tusj && g.tusj.til > g.tusj.fra ? { from: g.tusj.fra, to: g.tusj.til, ...(g.tusj.tekst?.trim() ? { label: g.tusj.tekst.trim() } : {}) } : undefined;
    graph = { ...figure, ...(band ? { band } : {}) };
  }

  const step = args.steg && args.steg.n <= args.steg.av ? { n: args.steg.n, of: args.steg.av } : undefined;
  const board: Board = {
    kind: "board",
    id,
    ...(args.tittel?.trim() ? { title: args.tittel.trim() } : {}),
    lines,
    marks,
    ...(graph ? { graph } : {}),
    ...(step ? { step } : {}),
  };
  const turn = lines.findIndex((l) => l.status === "din_tur") + 1;
  const summary = [
    `Tavla vises nå ved siden av samtalen${lines.length ? ` med ${lines.length} linjer` : ""}${graph ? " og grafen" : ""}.`,
    checked.length
      ? `CAS bekreftet bare disse kontrollene, ikke linjene slik du skrev dem: ${checked.join("; ")}. Eleven ser kontrollen ved «Riktig»-merket («Sjekket med CAS: …»), så hver kontroll må si nøyaktig det samme som linjen sin; gjør den ikke det, skriv tavla på nytt.`
      : "",
    refuted.length
      ? `CAS fant at disse kontrollene ikke stemmer for alle x: ${refuted.join("; ")}. Er en av dem en likning som skal løses, eller et steg i å løse den, er linjen ikke feil: skriv tavla på nytt uten status på den.`
      : "",
    turn ? `Linje ${turn} er elevens tur.` : "",
    "Den står allerede ved siden av svaret ditt, så ikke skriv utregningen på nytt i teksten, og ikke skriv noen markør for den. Skriv forklaringen i svaret og vis til linjene med nummer («i linje 2»). Eleven kan peke på linjene for å spørre.",
  ]
    .filter(Boolean)
    .join(" ");
  return { board, checks, summary };
}
