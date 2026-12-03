/**
 * The board (`tavle`): a panel beside the conversation where the tutor writes a calculation line by line, marks the
 * lines it has checked as right, puts its yellow marker («tusj») over the part that matters, leaves the next line to
 * the student with a gap to fill, and may draw a graph. The newest board in the conversation is the one shown.
 *
 * Everything is checked here before it reaches the student: every line must be LaTeX KaTeX can draw, a marked part
 * must be a whole sub-expression of its line, and a line marked «riktig» must say what it claims as an equation the
 * CAS confirms (`kontroll`). The «riktig» badge stands on exactly what was checked: such a line is drawn from the
 * checked equation as the CAS writes it, not from the model's LaTeX; one the CAS can't write faithfully is shown
 * without the badge. Model text is cleaned of NUL and half characters first. The graph is computed by the CAS like
 * vis_graf's.
 */
import { randomBytes } from "node:crypto";
import type { Tool } from "@earendil-works/pi-ai";
import { z } from "zod";
import { findPart, lineProblem } from "@/lib/board";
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
      "The line in standard LaTeX, without $. Copy a student's line as they wrote it, errors included. In a din_tur line, \\square is the gap the student fills. A riktig line is drawn from kontroll instead (see kontroll)."
    ),
  status: z
    .enum(["riktig", "feil", "din_tur"])
    .optional()
    .describe("riktig: checked with kontroll. feil: something in it doesn't hold. din_tur: the line the student works on now. Leave out for lines you just write."),
  kontroll: z
    .string()
    .max(300)
    .optional()
    .describe(
      "Required for riktig, optional for feil: what the line claims, as a Giac equation the CAS compares, written as the line reads, e.g. diff(x^2,x)=2*x or x^2-5*x+6=(x-2)*(x-3). A riktig line is shown as the CAS writes this equation, so the badge is on exactly what was checked; use plain expressions (no solve, limit, int or sum), or the line is shown without the badge."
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
  graf: graphSchema.optional().describe("A graph on the board, drawn exactly by the CAS, as vis_graf draws it."),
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
    "Write on the board, a panel beside the conversation: a calculation line by line, with lines you have checked marked riktig, your yellow marker (tusj) over the part that matters, and the next line left to the student (din_tur, with a \\square gap). It can also hold a graph the student should explore. The student can point at any line or spot on it to ask. Each call replaces the board, so send all its lines. Use it for a photo of the student's work, a calculation in several steps, or a graph to explore; not for short answers.",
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

/** Zero, or a list of zeros: the CAS found the two sides equal. */
const isZero = (output: string) => /^\[?\s*0(\s*,\s*0)*\s*\]?$/.test(output.trim());

/**
 * Giac's LaTeX for the parts of its notation it writes faithfully. Some it gets wrong or leaves as a function name
 * (`\lim` without its point, `ln(x)^2` as «\ln\^{2}x», `\mathrm{solve}(…)`): a line written that way would not
 * say what was checked, so it is not drawn at all.
 */
export function checkedLatex(giac: string): string | null {
  const text = giac.trim().replace(/^"|"$/g, "");
  if (!text || /\\mathrm\{|\\\^|\\lim|\\int|\\sum|\\operatorname|"/.test(text)) return null;
  const latex = text
    // d/dx, as in school, rather than Giac's partial derivative.
    .replace(/\\partial /g, "\\mathrm{d} ")
    // «2\cdot x» is «2x»; a dot stays between letters and before a fraction.
    .replace(/(\d)\\cdot\s*(?=[a-zA-Z])/g, "$1 ")
    .trim();
  return lineProblem(latex) ? null : latex;
}

/** The checked equation as the board draws it, or null when the CAS can't write it faithfully. */
async function renderChecked(left: string, right: string, signal?: AbortSignal): Promise<string | null> {
  const result = await casEval(`latex(quote(${left}))+" = "+latex(quote(${right}))`, CHECK_TIMEOUT_MS, signal);
  return result.ok ? checkedLatex(result.output) : null;
}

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
  const checked: number[] = [];
  const unmarked: number[] = [];
  for (const [i, l] of args.linjer.entries()) {
    const n = i + 1;
    let latex = l.latex.trim().replace(/^\$+|\$+$/g, "").trim();
    let status = l.status;
    const problem = lineProblem(latex);
    if (problem) return { error: `Linje ${n} ${problem}: ${latex}` };
    if (l.status === "riktig" && !l.kontroll) {
      return { error: `Linje ${n} er merket riktig uten kontroll. Gi kontroll: det linjen påstår, som en Giac-likning CAS kan sjekke (f.eks. diff(x^2,x)=2*x).` };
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
        return { error: `CAS sier at linje ${n} stemmer (forskjellen er 0), så den er ikke feil. Se på linjen igjen.` };
      }
      if (l.status === "riktig") {
        // The badge goes on the checked equation itself, as the CAS writes it; without that, no badge.
        const shown = budget.signal?.aborted || !budget.take() ? null : await renderChecked(pair[0], pair[1], budget.signal);
        if (shown) {
          checks++;
          latex = shown;
          checked.push(n);
        } else {
          status = undefined;
          unmarked.push(n);
        }
      }
    }
    lines.push({
      latex,
      ...(status ? { status } : {}),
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
    checked.length ? `CAS bekreftet linje ${checked.join(", ")}, og de vises slik CAS skriver kontrollen.` : "",
    unmarked.length
      ? `Linje ${unmarked.join(", ")} stemmer, men vises uten «riktig» fordi CAS ikke kan skrive kontrollen som en linje (bruk enkle uttrykk, ikke solve, limit, int eller sum).`
      : "",
    turn ? `Linje ${turn} er elevens tur.` : "",
    "Den står allerede ved siden av svaret ditt, så ikke skriv utregningen på nytt i teksten, og ikke skriv noen markør for den. Skriv forklaringen i svaret og vis til linjene med nummer («i linje 2»). Eleven kan peke på linjene for å spørre.",
  ]
    .filter(Boolean)
    .join(" ");
  return { board, checks, summary };
}
