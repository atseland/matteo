import { existsSync } from "node:fs";
import { createModels, type ToolCall } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import type { Board, Figure, Highlight, Video } from "@/lib/ui-types";
import { valueTable } from "@/lib/graph-data";
import { branchPoints, buildFigure, exactNumber, parseValue, segments, viewRange } from "./graph";
import { MAX_CAS_CALLS } from "../cas-tool";
import { runTutorTurn } from "../tutor-turn";
import { readArguments, runTutorTool, TUTOR_TOOLS, type TurnContext } from "./index";

const call = (name: string, args: ToolCall["arguments"]): ToolCall => ({ type: "toolCall", id: `c-${name}`, name, arguments: args });
const text = (r: Awaited<ReturnType<typeof runTutorTool>>) => r.content.map((c) => (c.type === "text" ? c.text : "")).join("");

function context(over: Partial<TurnContext> = {}) {
  const placed: (Figure | Video | Board)[] = [];
  const highlights: Highlight[] = [];
  const ctx: TurnContext = {
    subject: "r1",
    conversationText: () => "Vi deriverer: $$f'(x) = 2(4x-1) \\cdot 4$$",
    answerText: () => "",
    figures: new Map(),
    videos: new Map(),
    place: (item) => placed.push(item),
    highlight: (h) => highlights.push(h),
    drawn: 0,
    graphCasCalls: 0,
    ...over,
  };
  return { ctx, placed, highlights };
}

describe("graph values", () => {
  it("reads real numbers and treats everything else as a gap", () => {
    expect(parseValue("1.0686475e+13")).toBe(1.0686475e13);
    expect(parseValue("-0.5")).toBe(-0.5);
    for (const t of ["infinity", "-infinity", "undef", "3.1415927*i", "i"]) expect(parseValue(t)).toBeNull();
  });

  it("breaks a curve at gaps and at a jump across an asymptote", () => {
    const xs = [-2, -1, 0.9, 1.1, 2, 3];
    const ys = [-0.33, -0.5, -10, 10, 1, 0.5];
    expect(segments(xs, ys, [-12, 12]).map((s) => s.length)).toEqual([3, 3]);
    expect(segments([0, 1, 2, 3], [1, null, 2, 3], [-5, 5])).toEqual([[[2, 2], [3, 3]]]);
  });

  it("breaks a piecewise function where it changes branch, leaving out the sample at the boundary", () => {
    expect(branchPoints("piecewise(x<1, x+1, x==1, 5, x-1)")).toEqual([1, 1]);
    expect(branchPoints("x^2-1")).toEqual([]);
    const xs = [0, 0.5, 1, 1.5, 2];
    expect(segments(xs, [1, 1.5, 5, 0.5, 1], [-5, 5], [1])).toEqual([[[0, 1], [0.5, 1.5]], [[1.5, 0.5], [2, 1]]]);
  });

  it("reads lists and numbers a model sent as JSON text", () => {
    const schema = TUTOR_TOOLS.find((t) => t.name === "vis_graf")!.parameters;
    const args = readArguments({ funksjoner: '[{"uttrykk":"x^2"}]', x_min: "-2", x_max: 3, tittel: "12" }, schema);
    expect(args).toEqual({ funksjoner: [{ uttrykk: "x^2" }], x_min: -2, x_max: 3, tittel: "12" });
    expect(readArguments({ x_min: "mange" }, schema)).toEqual({ x_min: "mange" });
  });

  it("picks a view from the middle of the values, so one huge value doesn't flatten the curve", () => {
    const values = [...Array.from({ length: 98 }, (_, i) => i / 10), 1e9, -1e9];
    const [lo, hi] = viewRange(values, []);
    expect(lo).toBeGreaterThan(-5);
    expect(hi).toBeLessThan(20);
  });
});

// A test that ends by discarding the Giac worker (a full queue, a timeout) makes the next one load the engine again,
// which can take several seconds on a CI runner: hence the longer timeout for each test.
describe("exactNumber", () => {
  it("writes a number as the fraction its decimals are", () => {
    expect([1.23456, -0.5, 2, 1e-7, 2.5e21].map(exactNumber)).toEqual([
      "(123456)/10^5",
      "(-5)/10^1",
      "(2)*10^0",
      "(1)/10^7",
      "(25)*10^20",
    ]);
  });
});

describe.skipIf(!existsSync(giacPath()))("buildFigure (real Giac)", { timeout: 30_000 }, () => {
  // The first call loads the WebAssembly engine, which can take seconds on a CI runner; keep it out of the tests.
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("draws 1/(x-1) as two pieces and puts a point on the curve", async () => {
    const figure = await buildFigure("g1", {
      functions: [{ expression: "1/(x-1)", label: "f" }],
      x: [-3, 4],
      points: [{ label: "A", x: 2 }],
      lines: [{ axis: "x", value: 1, label: "x = 1" }],
    });
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.curves[0].segments).toHaveLength(2);
    expect(figure.points).toEqual([{ label: "A", x: 2, y: 1 }]);
  });

  it("lets the model draw a graph and point at it in one answer", async () => {
    const faux = fauxProvider({ tokensPerSecond: 0 });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxText("Se på grafen."),
          fauxToolCall("vis_graf", { funksjoner: [{ uttrykk: "x^3-3*x", navn: "f" }], x_min: -3, x_max: 3, punkter: [{ navn: "toppunkt", x: -1 }] }),
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(fauxToolCall("pek", { figur: "g1", punkt: "toppunkt" }), { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxText("Her snur grafen.")),
    ]);
    const { ctx, placed, highlights } = context();
    let answer = "";
    const result = await runTutorTurn({
      models,
      model: faux.getModel(),
      systemPrompt: "test",
      messages: [{ role: "user", content: "Hvor er toppunktet?", timestamp: Date.now() }],
      onText: (d) => (answer += d),
      tools: TUTOR_TOOLS,
      runTool: (c, n) => runTutorTool(c, ctx, n),
    });
    expect(result.failure).toBeUndefined();
    expect(placed).toHaveLength(1);
    expect((placed[0] as Figure).points).toEqual([{ label: "toppunkt", x: -1, y: 2 }]);
    expect(highlights).toEqual([{ target: "figure", figure: "g1", point: "toppunkt" }]);
    expect(answer).toContain("Her snur grafen.");
  });

  it("puts a hole at the limit where the function isn't defined", async () => {
    const figure = await buildFigure("g1", {
      functions: [{ expression: "(x^2-4)/(x-2)" }],
      x: [0, 4],
      points: [{ label: "hull", x: 2, open: true }],
    });
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.points).toEqual([{ label: "hull", x: 2, y: 4, open: true, on: "f" }]);
  });

  it("computes a table of values around a hole, exactly, in one call of the answer's CAS budget", async () => {
    let taken = 0;
    const figure = await buildFigure(
      "g1",
      { functions: [{ expression: "(x^2-4)/(x-2)" }, { expression: "x^2" }], x: [0, 4], points: [{ label: "hull", x: 2, y: 4, open: true }] },
      { take: () => (taken++, true) }
    );
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.table).toEqual({
      x: [1.9, 1.99, 2, 2.01, 2.1],
      values: [
        [3.9, 3.99, null, 4.01, 4.1],
        [3.61, 3.9601, 4, 4.0401, 4.41],
      ],
    });
    // One call per curve, and one for the table.
    expect(taken).toBe(3);
  });

  it("looks at a hole at its exact x, which is only rounded where it is shown", async () => {
    const figure = await buildFigure("g1", {
      functions: [{ expression: "(x^2-1.23456^2)/(x-1.23456)" }],
      x: [0, 3],
      points: [{ label: "hull", x: 1.23456, open: true }],
    });
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.points[0]).toMatchObject({ x: 1.23456, y: 2.469 });
    const row = figure.table!.x.indexOf(1.23456);
    expect(row).toBeGreaterThan(-1);
    expect(figure.table!.values[0][row]).toBeNull();
    expect(figure.table!.values[0].filter((v) => v === null)).toHaveLength(1);
  });

  it("leaves the table to the samples when the budget has no room for it", async () => {
    let room = 1;
    const figure = await buildFigure("g1", { functions: [{ expression: "x^2" }], x: [-2, 2] }, { take: () => room-- > 0 });
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.table).toBeUndefined();
    expect(valueTable(figure)).toMatchObject({ exact: false });
    expect(valueTable(figure).rows.length).toBeGreaterThan(0);
  });

  it("draws a piecewise function as separate pieces", async () => {
    const figure = await buildFigure("g1", { functions: [{ expression: "piecewise(x<1, x+1, x-1)" }], x: [-2, 4] });
    if (typeof figure === "string") throw new Error(figure);
    expect(figure.curves[0].segments).toHaveLength(2);
  });

  it("splits the curve at a hole, also one that stepping in floats would land beside", async () => {
    for (const [expression, x, hole] of [
      ["(x^2-4)/(x-2)", [0, 4], 2],
      ["(x^2-0.49)/(x-0.7)", [0, 2.4], 0.7],
      ["(x^2-1/9)/(x-1/3)", [-1, 3], 1 / 3],
      ["sin(x)/x", [-5, 5], 0],
    ] as const) {
      const figure = await buildFigure("g1", { functions: [{ expression }], x: [...x] });
      if (typeof figure === "string") throw new Error(figure);
      const { segments } = figure.curves[0];
      expect(segments, expression).toHaveLength(2);
      expect(segments[0].at(-1)![0], expression).toBeLessThan(hole);
      expect(segments[1][0][0], expression).toBeGreaterThan(hole);
    }
  });

  it("splits only the curve with the named hole at it, also between two samples", async () => {
    const figure = await buildFigure("g1", {
      functions: [{ expression: "(x^2-1/49)/(x-1/7)" }, { expression: "x" }],
      x: [-1, 1],
      points: [{ label: "hull", x: 1 / 7, open: true }],
    });
    if (typeof figure === "string") throw new Error(figure);
    const [holed, whole] = figure.curves.map((c) => c.segments);
    expect(holed).toHaveLength(2);
    expect(holed[0].at(-1)![0]).toBeLessThan(1 / 7);
    expect(holed[1][0][0]).toBeGreaterThan(1 / 7);
    expect(whole).toHaveLength(1);
  });

  it("counts its CAS calls in the answer's budget, and stops when the budget is spent", async () => {
    let taken = 0;
    const figure = await buildFigure(
      "g1",
      { functions: [{ expression: "x^2" }, { expression: "x" }], x: [-2, 2], points: [{ label: "P", x: 1 }] },
      { take: () => (taken++, true) }
    );
    expect(typeof figure).toBe("object");
    // One call per curve, one for the point's value and one for the table.
    expect(taken).toBe(4);

    const spent = await buildFigure("g1", { functions: [{ expression: "x^2" }], x: [-2, 2] }, { take: () => false });
    expect(spent).toMatch(/CAS-budsjettet/);
  });

  it("shares the budget with the cas tool through the turn", async () => {
    const { ctx } = context();
    // 19 of 20 calls are spent by the model: the graph may take one and no more.
    const result = await runTutorTool(
      call("vis_graf", { funksjoner: [{ uttrykk: "x^2" }, { uttrykk: "x" }], x_min: -2, x_max: 2 }),
      ctx,
      MAX_CAS_CALLS - 1
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/CAS-budsjettet/);
    expect(ctx.graphCasCalls).toBe(1);
    // The model's own cas call now sees the graph's call as spent too.
    const cas = await runTutorTool(call("cas", { expression: "1+1" }), ctx, MAX_CAS_CALLS - 1);
    expect(cas.isError).toBe(true);
    expect(text(cas)).toMatch(/limit/);
  });

  it("starts nothing once the answer has been stopped", async () => {
    const stopped = new AbortController();
    stopped.abort();
    const { ctx, placed } = context({ signal: stopped.signal });
    for (const c of [
      call("cas", { expression: "1+1" }),
      call("fagstoff", { sporsmal: "kjerneregelen" }),
      call("vis_graf", { funksjoner: [{ uttrykk: "x^2" }], x_min: -1, x_max: 1 }),
    ]) {
      const result = await runTutorTool(c, ctx, 0);
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/stopped/);
    }
    expect(placed).toEqual([]);
    expect(ctx.graphCasCalls).toBe(0);
  });

  it("turns a graph away when the CAS queue is full", async () => {
    process.env.CAS_MAX_QUEUE = "1";
    try {
      const busy = casEval("x:=0;while(true){x:=x+1;}", 800);
      const result = await buildFigure("g1", { functions: [{ expression: "x^2" }], x: [-2, 2] });
      expect(result).toMatch(/busy/);
      await busy;
    } finally {
      delete process.env.CAS_MAX_QUEUE;
    }
  }, 30_000);

  it("writes the student's calculation on the board, with the checked lines, the marker and the gap", async () => {
    const { ctx, placed } = context();
    const result = await runTutorTool(
      call("tavle", {
        tittel: "Oppgave 3: Deriver funksjonen",
        linjer: [
          { latex: "f(x) = x^2 \\cdot e^x" },
          { latex: "(u \\cdot v)' = u'v + uv'" },
          { latex: "u = x^2 \\to u' = 2x", status: "riktig", kontroll: "diff(x^2,x)=2*x" },
          { latex: "f'(x) = 2x \\cdot e^x" },
          { latex: "f'(x) = 2x \\cdot e^x + \\square", status: "din_tur" },
        ],
        tusj: [{ linje: 2, utsnitt: "uv'", tekst: "Se her: dette leddet mangler i linje 4" }],
        steg: { n: 3, av: 3 },
      }),
      ctx,
      0
    );
    expect(result.isError).toBe(false);
    // The tutor is told exactly what was checked, never that the drawn line itself is verified.
    expect(text(result)).toContain("CAS bekreftet bare disse kontrollene, ikke linjene slik du skrev dem: linje 3: diff(x^2,x) = 2*x.");
    expect(text(result)).toMatch(/må si nøyaktig det samme som linjen/);
    const board = placed[0] as Board;
    expect(board.kind).toBe("board");
    expect(board.lines.map((l) => l.status)).toEqual([undefined, undefined, "riktig", undefined, "din_tur"]);
    // The «riktig» line is the model's LaTeX; the badge carries the equation the CAS confirmed.
    expect(board.lines[2]).toEqual({ latex: "u = x^2 \\to u' = 2x", status: "riktig", check: "diff(x^2,x) = 2*x" });
    expect(board.lines[3]).toEqual({ latex: "f'(x) = 2x \\cdot e^x" });
    const line2 = board.lines[1].latex;
    expect(board.marks).toEqual([{ line: 2, start: line2.indexOf("uv'"), end: line2.length, label: "Se her: dette leddet mangler i linje 4" }]);
    expect(board.step).toEqual({ n: 3, of: 3 });
    // The checks are CAS calls in the answer's budget.
    expect(ctx.graphCasCalls).toBe(1);
    expect(ctx.boardChecks).toBe(1);
  });

  it("refuses a line marked right that the CAS doesn't confirm, or that wasn't checked", async () => {
    const wrong = await runTutorTool(
      call("tavle", { linjer: [{ latex: "f'(x) = 2x e^x", status: "riktig", kontroll: "diff(x^2*exp(x),x)=2*x*exp(x)" }] }),
      context().ctx,
      0
    );
    expect(text(wrong)).toMatch(/linje 1 ikke stemmer/);
    const unchecked = await runTutorTool(call("tavle", { linjer: [{ latex: "u' = 2x", status: "riktig" }] }), context().ctx, 0);
    expect(text(unchecked)).toMatch(/uten kontroll/);
    const marker = await runTutorTool(call("tavle", { linjer: [{ latex: "a + b" }], tusj: [{ linje: 1, utsnitt: "c", tekst: "Se her" }] }), context().ctx, 0);
    expect(text(marker)).toMatch(/står ikke i linjen/);
    const latex = await runTutorTool(call("tavle", { linjer: [{ latex: "\\frac{1}{" }] }), context().ctx, 0);
    expect(text(latex)).toMatch(/Linje 1 er ikke gyldig LaTeX/);
    // A point can't take the name the board gives a spot the student clicks, or it would stand in for that spot.
    const named = await runTutorTool(
      call("tavle", { graf: { funksjoner: [{ uttrykk: "x" }], x_min: 0, x_max: 4, punkter: [{ navn: "punktet", x: 1, y: 1 }] } }),
      context().ctx,
      0
    );
    expect(text(named)).toMatch(/kan ikke hete «punktet»/);
  });

  it("has no way to mark a line wrong", async () => {
    const { ctx, placed } = context();
    const result = await runTutorTool(
      call("tavle", { linjer: [{ latex: "f'(x) = 2x e^x", status: "feil", kontroll: "diff(x^2*exp(x),x)=2*x*exp(x)" }] }),
      ctx,
      0
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/Ugyldig tavle: linjer\.0\.status/);
    expect(placed).toEqual([]);
  });

  it("refuses a filler graph: one straight line without a named point", async () => {
    const graph = (graf: object) => {
      const { ctx, placed } = context();
      return runTutorTool(call("tavle", { graf: { x_min: -2, x_max: 4, ...graf } }), ctx, 0).then((result) => ({ result, placed }));
    };
    for (const graf of [
      { funksjoner: [{ uttrykk: "x/2" }] },
      { funksjoner: [{ uttrykk: "x" }], tusj: { fra: 0, til: 0.1 } },
      { funksjoner: [{ uttrykk: "(x+1)*3" }], linjer: [{ akse: "y", verdi: 1 }] },
    ]) {
      const { result, placed } = await graph(graf);
      expect(text(result)).toMatch(/bare én rett linje/);
      expect(placed).toEqual([]);
    }
    // Two lines, a named point, a curve, or a corner is something to look at.
    for (const graf of [
      { funksjoner: [{ uttrykk: "x" }, { uttrykk: "2*x+1" }] },
      { funksjoner: [{ uttrykk: "x^2" }] },
      { funksjoner: [{ uttrykk: "abs(x)" }] },
    ]) {
      expect((await graph(graf)).result.isError).toBe(false);
    }
    const { result, placed } = await graph({ funksjoner: [{ uttrykk: "2*x+1" }], punkter: [{ navn: "A", x: 1 }] });
    expect(result.isError).toBe(false);
    expect((placed[0] as Board).graph?.points).toEqual([{ label: "A", x: 1, y: 3 }]);
  });

  it("keeps the model's LaTeX on a right line the CAS can't render, with the check it confirmed", async () => {
    const { ctx, placed } = context();
    const result = await runTutorTool(
      call("tavle", {
        linjer: [
          { latex: "x = 2 \\lor x = 3", status: "riktig", kontroll: "solve(x^2-5*x+6=0,x)=[2,3]" },
          { latex: "f''(x) = 12x^2", status: "riktig", kontroll: "diff(x^4,x,2)=12*x^2" },
        ],
        tusj: [{ linje: 2, utsnitt: "12x^2", tekst: "Se her" }],
      }),
      ctx,
      0
    );
    expect(result.isError).toBe(false);
    const board = placed[0] as Board;
    expect(board.lines).toEqual([
      { latex: "x = 2 \\lor x = 3", status: "riktig", check: "solve(x^2-5*x+6=0,x) = [2,3]" },
      { latex: "f''(x) = 12x^2", status: "riktig", check: "diff(x^4,x,2) = 12*x^2" },
    ]);
    // A marker over the model's notation still finds it: the line is not rewritten by the CAS.
    expect(board.marks).toEqual([{ line: 2, start: 9, end: 14, label: "Se her" }]);
    expect(text(result)).toContain("linje 1: solve(x^2-5*x+6=0,x) = [2,3]; linje 2: diff(x^4,x,2) = 12*x^2");
  });

  it("cleans NUL and half characters out of what the model writes on the board", async () => {
    const { ctx, placed } = context();
    const result = await runTutorTool(
      call("tavle", { tittel: "Opp\u0000gave", linjer: [{ latex: "a +\u0000 b", notat: "se\ud800 her" }] }),
      ctx,
      0
    );
    expect(result.isError).toBe(false);
    const board = placed[0] as Board;
    expect(board.title).toBe("Oppgave");
    expect(board.lines[0]).toEqual({ latex: "a + b", note: "se\ufffd her" });
  });

  it("refuses a graph whose range can't be drawn", async () => {
    expect(await buildFigure("g1", { functions: [{ expression: "x" }], x: [1e15, 1e15 + 1] })).toMatch(/x-intervallet kan ikke tegnes/);
    expect(await buildFigure("g1", { functions: [{ expression: "x" }], x: [0, 1], y: [2, 2] })).toMatch(/y-intervallet kan ikke tegnes/);
  });

  it("draws a graph on the board, with the marker over an interval", async () => {
    const { ctx, placed } = context();
    const result = await runTutorTool(
      call("tavle", {
        linjer: [{ latex: "\\lim_{x \\to 2} f(x) = \\square", status: "din_tur" }],
        graf: { funksjoner: [{ uttrykk: "(x^2-4)/(x-2)", navn: "f" }], x_min: -3, x_max: 6, punkter: [{ navn: "hull", x: 2, apen: true }], tusj: { fra: 1.5, til: 2.5, tekst: "Se her" } },
      }),
      ctx,
      0
    );
    expect(result.isError).toBe(false);
    const board = placed[0] as Board;
    expect(board.graph?.points).toEqual([{ label: "hull", x: 2, y: 4, open: true, on: "f" }]);
    expect(board.graph?.band).toEqual({ from: 1.5, to: 2.5, label: "Se her" });
    expect(ctx.drawn).toBe(1);
  });

  it("tells the model when an expression can't be drawn or a point isn't defined", async () => {
    expect(await buildFigure("g1", { functions: [{ expression: "x:=2" }], x: [0, 1] })).toMatch(/kan ikke tegnes/);
    expect(await buildFigure("g1", { functions: [{ expression: "ln(x)" }], x: [0.1, 3], points: [{ label: "P", x: -1 }] })).toMatch(
      /ikke definert/
    );
  });
});

describe("page actions", () => {
  it("points at a formula only if it is in the conversation, spacing aside", async () => {
    const { ctx, highlights } = context();
    const ok = await runTutorTool(call("pek", { formel: "f'(x)=2(4x-1)\\cdot 4" }), ctx, 0);
    expect(ok.isError).toBe(false);
    expect(highlights).toEqual([{ target: "formula", latex: "f'(x)=2(4x-1)\\cdot 4" }]);
    const missing = await runTutorTool(call("pek", { formel: "g'(x) = 3" }), ctx, 0);
    expect(missing.isError).toBe(true);
    // Math in plain text (the student's message) isn't an element that can light up.
    const inText = context({ conversationText: () => "jeg fikk f'(x) = 2(4x-1), er det riktig?" }).ctx;
    expect((await runTutorTool(call("pek", { formel: "f'(x) = 2(4x-1)" }), inText, 0)).isError).toBe(true);
  });

  it("points at a graph's marked point, and refuses a point that isn't there", async () => {
    const figure: Figure = {
      kind: "figure", id: "g1", x: [0, 1], y: [0, 1], curves: [], points: [{ label: "toppunkt", x: 0.5, y: 1 }], lines: [],
    };
    const { ctx, highlights } = context({ figures: new Map([["g1", figure]]) });
    expect((await runTutorTool(call("pek", { figur: "g1", punkt: "toppunkt" }), ctx, 0)).isError).toBe(false);
    expect(highlights).toEqual([{ target: "figure", figure: "g1", point: "toppunkt" }]);
    expect(text(await runTutorTool(call("pek", { figur: "g1", punkt: "bunnpunkt" }), ctx, 0))).toMatch(/har ikke noe punkt/);
    expect((await runTutorTool(call("pek", { figur: "g7" }), ctx, 0)).isError).toBe(true);
  });

  it("shows only videos the search found", async () => {
    const url = "https://players.brightcove.net/1/x_default/index.html?videoId=2";
    const { ctx, placed } = context({
      videos: new Map([[url, { title: "Kjerneregelen", url, page: "Kjerneregelen" }]]),
      answerText: () => "Kjerneregelen sier at du deriverer den ytre funksjonen og ganger med den deriverte av kjernen.",
    });
    expect((await runTutorTool(call("vis_video", { url }), ctx, 0)).isError).toBe(false);
    expect(placed).toEqual([{ kind: "video", id: "v1", title: "Kjerneregelen", url, page: "Kjerneregelen" }]);
    expect((await runTutorTool(call("vis_video", { url: "https://example.test/annen" }), ctx, 0)).isError).toBe(true);
  });

  it("tells the model when it shows a video before it has written anything to the student", async () => {
    const url = "https://players.brightcove.net/1/x_default/index.html?videoId=2";
    const videos = new Map([[url, { title: "Asymptoter", url, page: "Asymptoter" }]]);
    const first = context({ videos, answerText: () => "\n\n[[figur:g1]]\n\n" }).ctx;
    expect(text(await runTutorTool(call("vis_video", { url }), first, 0))).toMatch(/ikke skrevet noe til eleven/);
    const later = context({ videos, answerText: () => "Vi finner først den vertikale asymptoten. ".repeat(3) }).ctx;
    expect(text(await runTutorTool(call("vis_video", { url }), later, 0))).not.toMatch(/ikke skrevet noe/);
  });

  it("stops drawing after four graphs in one answer", async () => {
    const { ctx } = context({ drawn: 4 });
    const result = await runTutorTool(call("vis_graf", { funksjoner: [{ uttrykk: "x" }], x_min: 0, x_max: 1 }), ctx, 0);
    expect(text(result)).toMatch(/nok grafer/);
  });

  it("answers an unknown tool with an error", async () => {
    expect((await runTutorTool(call("tegn_brok", {}), context().ctx, 0)).isError).toBe(true);
  });
});

// The knowledge tools against the database, with a fixture of their own.
describe.skipIf(!hasDatabase)("knowledge tools", () => {
  const SUBJECT = "test-tools";
  const id = (s: string) => `tt-${s}`;

  beforeAll(async () => {
    await cleanup();
    await query(
      `INSERT INTO kg_nodes (id, subject, kind, label, aliases, summary, course, names, anchor, status)
       VALUES ($1, $2, 'rule', 'Kjerneregelen', '{kjerneregel}', 'Deriver ytre, gang med indre.', 'R1', 'kjerneregelen | kjerneregel', 'Ytre ganger indre.', 'must')`,
      [id("chain-rule"), SUBJECT]
    );
    const unit = (uid: string, role: string, solutions: string[], check: object | null) =>
      query(
        `INSERT INTO content_units (id, subject, doc_id, doc_title, doc_type, kind, headings, role, focus, context,
                                    searchable, search_text, solutions, solution_check)
         VALUES ($1, $2, 'tt-doc', 'Kjerneregelen', 'Oppgave', 'subtask', '{"Oppgave 1","a)"}', $3, $4, $4, true, $4, $5, $6)`,
        [id(uid), SUBJECT, role, `Deriver oppgave ${uid}.`, solutions, check ? JSON.stringify(check) : null]
      );
    await unit("a", "exercise", ["NDLA løsningsforslag:\n\n$f'(x) = 8(4x-1)$"], { verdict: "error", answer: "8(4x-1)", note: "Fortegnsfeil." });
    await unit("b", "exercise", [], null);
    await unit("c", "exam", [], null);
    for (const u of ["a", "b", "c"])
      await query(`INSERT INTO unit_nodes (unit_id, node_id, relation) VALUES ($1, $2, 'target')`, [id(u), id("chain-rule")]);
  });

  afterAll(cleanup);

  async function cleanup() {
    await query("DELETE FROM content_units WHERE subject = $1", [SUBJECT]);
    await query("DELETE FROM kg_nodes WHERE subject = $1", [SUBJECT]);
  }

  const ctx = () => context({ subject: SUBJECT }).ctx;

  it("gives the worked solution for the tutor only, with the CAS check, and says when there is none", async () => {
    const result = text(await runTutorTool(call("fasit", { oppgave: id("a") }), ctx(), 0));
    expect(result).toMatch(/bare for deg/);
    expect(result).toContain("$f'(x) = 8(4x-1)$");
    expect(result).toMatch(/fant en feil.*Fortegnsfeil.*Riktig sluttsvar: 8\(4x-1\)/s);
    expect(text(await runTutorTool(call("fasit", { oppgave: id("b") }), ctx(), 0))).toMatch(/ikke noe løsningsforslag/);
  });

  it("finds practice tasks for a concept by a misspelled name, leaving out those already given", async () => {
    const result = text(await runTutorTool(call("ovingsoppgaver", { begrep: "kjerneregl", type: "oppgave", utelat: [id("a")] }), ctx(), 0));
    expect(result).toContain(`id ${id("b")}`);
    expect(result).not.toContain(`id ${id("a")}`);
    expect(result).not.toContain(`id ${id("c")}`);
  });

  it("looks up a concept with its anchor", async () => {
    const result = text(await runTutorTool(call("begrep", { navn: "kjerneregelen" }), ctx(), 0));
    expect(result).toContain("Bærende betydning: Ytre ganger indre.");
    expect(text(await runTutorTool(call("begrep", { navn: "integrasjon" }), ctx(), 0))).toMatch(/Fant ikke/);
  });
});
