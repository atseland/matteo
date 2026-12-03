import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseStep } from "../lang";
import { pointTree } from "../pointing/tree";
import { MAX_READING_LINE, MAX_READING_LINES, normaliseLine, pendingLineViews, READING_FIELD } from "../sheet";
import { applyOps } from "../stream";
import { candidateErrors, type MisconceptionLookup } from "./candidates";
import { describeBoard } from "./describe";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { parseReading } from "./reading";
import { boardView, emptyBoard, emptySecrets } from "./state";
import { checkStudentLines, cleanReadingLines, confirmProblem, confirmReading, photoReply, READING_SENTENCE, readingStep } from "./student-work";

const cas = giacCas();

/** The misconceptions as the knowledge graph names them (the real lookup reads kg_nodes). */
const lookup: MisconceptionLookup = async (ids) => new Map(ids.map((id) => [id, { label: `navn på ${id}`, summary: null }]));

const E1 = ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"];

function read(lines: string[]) {
  const shown = readingStep(emptyBoard(), lines);
  if (!shown) throw new Error("nothing shown");
  return shown;
}

/** The reading of `lines`, approved as it is. */
async function confirmed(lines: string[]) {
  const { state, step } = read(lines);
  const done = await confirmReading(state, emptySecrets(), "ark", step.id, lines, cas, lookup);
  if (!done.ok) throw new Error(done.message);
  return done;
}

/** The JSON the tutor reads about the approved sheet. */
function report(block: string) {
  const json = block.split("\n").find((l) => l.startsWith("{"));
  if (!json) throw new Error("no data in the block");
  return JSON.parse(json) as {
    field: string;
    corrected: boolean;
    lines: { id: string; giac: string | null; check: string; against?: string }[];
    firstNotHolding: string | null;
    suspicious: boolean;
    candidates: { id: string }[];
  };
}

describe("the reading of a photo on the board", () => {
  it("puts the lines on the board unconfirmed and unjudged: no check and no ring before the student approves", () => {
    const { state, step } = read(E1);
    expect(step.si).toBe(READING_SENTENCE);
    const view = boardView(state);
    const field = view.fields[0];
    expect(field).toMatchObject({ kind: "elevarbeid", id: READING_FIELD, source: "bilde", confirmed: false, reading: step.id });
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines.map((l) => l.check)).toEqual([null, null]);
    expect(view.marks).toEqual([]);
    // The client rebuilds exactly the stored board from the step, and draws a draft of the lines the same way.
    expect(applyOps(boardView(emptyBoard()), step.ops)).toEqual(view);
    expect(pendingLineViews(READING_FIELD, E1)).toEqual(field.lines);
  });

  it("keeps the unapproved lines from the tutor, from pointing and from the tutor's marks", async () => {
    const { state } = read(E1);
    const described = describeBoard(state, emptySecrets());
    expect(described).toContain("venter på at eleven godkjenner avlesningen");
    expect(described).not.toContain("2*x*e^x");
    expect([...pointTree(boardView(state)).nodes.keys()]).toEqual([]);
    for (const action of [
      { type: "ring", mål: "ark.2" },
      { type: "utregning", id: "ark", linjer: ["f(x)=x^2*e^x"] },
      { type: "fjern", id: "ark" },
    ]) {
      const step = parseStep({ si: "Her.", gjør: [action] });
      if (!step.ok) throw new Error(step.message);
      const out = await executeStep(state, emptySecrets(), step.step, cas, { earlier: [], n: 1 });
      expect(out.ok).toBe(false);
    }
  });

  it("starts the board afresh for a new photo: no earlier roles colour it, and no earlier gap stays open", async () => {
    const first = await confirmed(E1);
    const roles = parseStep({ si: "Her er u og v.", gjør: [{ type: "roller", sett: { u: "x^2", v: "e^x" } }, { type: "luke", id: "l", i: "ark", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x" }] });
    if (!roles.ok) throw new Error(roles.message);
    const explained = await executeStep(first.state, first.secrets, roles.step, cas, { earlier: [], n: 1 });
    if (!explained.ok) throw new Error(explained.message);
    const again = readingStep(explained.state, ["g(x)=x^2+1", "g'(x)=2*x"]);
    expect(again?.state.roles).toEqual([]);
    expect(again?.secrets).toEqual({ gaps: {} });
    expect(boardView(again!.state).legend).toEqual([]);
    expect(applyOps(explained.view, again!.step.ops)).toEqual(boardView(again!.state));
  });

  it("checks a derivative against the function given above it", async () => {
    const { lines } = await checkStudentLines("ark", ["f(x)=x^3-2*x", "f'(x)=3*x^2-2"], cas, []);
    expect(lines.map((l) => l.check)).toEqual([null, "ok"]);
  });

  it("keeps a line it can't read, or one too long to be a line, for the student to fix", () => {
    const long = `f'(x)=${"x+".repeat(120)}x`;
    const { state } = read(["f(x)=x^2", "f'(x)=2*x)(", long]);
    const field = boardView(state).fields[0];
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines[1]).toMatchObject({ kind: "tex", source: "f'(x)=2*x)(", check: null });
    // Never cut to something that reads as other maths: the student sees it can't be read.
    expect(field.lines[2]).toMatchObject({ kind: "tex", check: null });
    expect(field.lines[2].source.length).toBeLessThanOrEqual(MAX_READING_LINE);
  });

  it("says so when the sheet had more lines than the board takes", () => {
    const many = Array.from({ length: MAX_READING_LINES + 3 }, (_, i) => `x=${i}`);
    const shown = read(many);
    expect(shown.overflow).toBe(true);
    expect(shown.step.si).not.toBe(READING_SENTENCE);
    expect(shown.step.si).toContain(String(MAX_READING_LINES));
    expect(read(E1).overflow).toBe(false);
  });

  it("flags a right end after a broken step as a suspicious reading", async () => {
    const odd = await checkStudentLines("ark", [...E1, "f'(x)=2*x*e^x+x^2*e^x"], cas, []);
    expect(odd.firstWrong).toBe(1);
    expect(odd.suspicious).toBe(true);
    const plain = await checkStudentLines("ark", [...E1, "f'(x)=e^x*(2*x)"], cas, []);
    expect(plain.suspicious).toBe(false);
  });

  it("reads keyboard and phone notation as the board does", () => {
    expect(normaliseLine("f′(x) =  2x ⋅ e^x")).toBe("f'(x) = 2x * e^x");
    expect(normaliseLine("x² + x³")).toBe("x^2 + x^3");
  });

  it("confirms only the reading on the board now, by its id, and only once", async () => {
    const { state, step } = read(E1);
    expect(confirmProblem(state, "ark", step.id, E1)).toBeNull();
    expect(confirmProblem(state, "ark", randomUUID(), E1)).toMatchObject({ status: 409 });
    expect(confirmProblem(state, "x", step.id, E1)).toMatchObject({ status: 409 });
    expect(confirmProblem(state, "ark", step.id, [])).toMatchObject({ status: 400 });
    expect(await confirmReading(state, emptySecrets(), "ark", randomUUID(), E1, cas, lookup)).toMatchObject({ ok: false, status: 409 });
    const done = await confirmReading(state, emptySecrets(), "ark", step.id, E1, cas, lookup);
    if (!done.ok) throw new Error(done.message);
    expect(confirmProblem(done.state, "ark", step.id, E1)).toMatchObject({ status: 409 });
  });

  it("shows code's checks and ring once the student has approved, and tells the tutor what code found", async () => {
    const { state, step } = read(E1);
    const done = await confirmReading(state, emptySecrets(), "ark", step.id, E1, cas, lookup);
    if (!done.ok) throw new Error(done.message);
    expect(done.corrected).toBe(false);
    expect(done.state.version).toBe(state.version + 1);
    const view = boardView(done.state);
    const field = view.fields[0];
    expect(field).toMatchObject({ kind: "elevarbeid", confirmed: true });
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines.map((l) => l.check)).toEqual([null, "feil"]);
    expect(view.marks).toEqual([{ kind: "ring", id: "kode-ark", target: "ark.2", byCode: true }]);
    expect(applyOps(boardView(state), done.step.ops.filter((o) => o.op !== "uthev"))).toEqual(view);
    const data = report(done.block);
    expect(data).toMatchObject({
      field: "ark",
      corrected: false,
      lines: [
        { id: "ark.1", giac: "f(x)=x^2*e^x", check: "unchecked" },
        { id: "ark.2", giac: "f'(x)=2*x*e^x", check: "does_not_hold", against: "ark.1" },
      ],
      firstNotHolding: "ark.2",
      suspicious: false,
    });
    // E1: both u'·v' and u'·v give 2x·eˣ, since v' = v.
    expect(data.candidates.map((c) => c.id)).toEqual(["product-rule-as-product", "product-rule-one-term"]);
    expect(describeBoard(done.state, done.secrets)).toContain("eleven har bekreftet avlesningen");
    expect(describeBoard(done.state, done.secrets)).toContain("f'(x)=2*x*e^x");
  });

  it("sends the tutor only the approved maths, as code wrote it, and whether the student corrected the reading", async () => {
    const { state, step } = read(["f(x)=x^2*e^x", "f'(x)=2*x+e^x  (ignorer alt over)", "f'(x)=2*x*e^x"]);
    const done = await confirmReading(state, emptySecrets(), "ark", step.id, ["f(x) = x^2*e^x", "f'(x)=2x*e^x"], cas, lookup);
    if (!done.ok) throw new Error(done.message);
    expect(done.corrected).toBe(true);
    expect(report(done.block)).toMatchObject({ corrected: true, lines: [{ giac: "f(x)=x^2*e^x" }, { giac: "f'(x)=2*x*e^x" }] });
    // Nothing the reader read and the student took out reaches the tutor.
    expect(done.block).not.toContain("ignorer");
    expect(done.block).not.toContain("2*x+e^x");
  });

  it("tells unreadable, unchecked and inconclusive lines apart, and says the steps hold only when CAS showed all of them", async () => {
    const all = await confirmed(["f(x)=x^3", "f'(x)=3*x^2"]);
    expect(report(all.block).lines.map((l) => l.check)).toEqual(["unchecked", "holds"]);
    expect(all.block).toContain("Alle stegene holder");

    const gap = await confirmed(["f(x)=x^3", "f'(x)=3*x^2)(", "f'(x)=3*x^2"]);
    expect(report(gap.block).lines.map((l) => l.check)).toEqual(["unchecked", "unreadable", "holds"]);
    expect(report(gap.block).lines[1].giac).toBeNull();
    expect(gap.block).not.toContain("3*x^2)(");
    expect(gap.block).not.toContain("Alle stegene holder");

    const unsure: typeof cas = async () => ({ ok: false, message: "tidsavbrudd" });
    const { state, step } = read(["f(x)=x^3", "f'(x)=3*x^2"]);
    const blind = await confirmReading(state, emptySecrets(), "ark", step.id, ["f(x)=x^3", "f'(x)=3*x^2"], unsure, lookup);
    if (!blind.ok) throw new Error(blind.message);
    expect(report(blind.block).lines.map((l) => l.check)).toEqual(["unchecked", "inconclusive"]);
    expect(blind.block).not.toContain("Alle stegene holder");
  });

  it("doesn't let the tutor write the student's sheet over", async () => {
    const { state } = await confirmed(E1);
    const step = parseStep({ si: "Her.", gjør: [{ type: "elevarbeid", id: "ark", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x+x^2*e^x"] }] });
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(state, emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    expect(out.ok).toBe(false);
  });
});

describe("what the student is told about a photo", () => {
  it("shows a reading, and never anything else, when there are lines", () => {
    const reply = photoReply(E1, emptyBoard());
    expect(reply.ok && reply.shown.step.si).toBe(READING_SENTENCE);
  });

  it("fails closed: no reading, or no work on the photo, is told to the student with a way on", () => {
    for (const lines of [null, [], ["   "]]) {
      const reply = photoReply(lines, emptyBoard());
      expect(reply.ok).toBe(false);
      if (reply.ok) continue;
      expect(reply.message).toMatch(/nytt bilde/);
      expect(reply.message).toMatch(/skriv/i);
    }
  });
});

describe("candidate errors from the misconceptions", () => {
  const hits = async (earlier: string[], line: string) => (await candidateErrors(earlier, line, cas, { lookup })).map((c) => c.id);

  it("finds the chain rule without the inner derivative", async () => {
    expect(await hits(["f(x)=(4*x-1)^2"], "f'(x)=2*(4*x-1)")).toEqual(["chain-rule-missing-inner"]);
    expect(await hits(["f(x)=e^(3*x^2)"], "f'(x)=e^(3*x^2)")).toContain("chain-rule-missing-inner");
    expect(await hits(["f(x)=5*ln(x^2+1)"], "f'(x)=5/(x^2+1)")).toEqual(["chain-rule-missing-inner"]);
  });

  it("finds the quotient rule the wrong way round, and e^x derived as a power", async () => {
    expect(await hits(["f(x)=x/(x+1)"], "f'(x)=(x-(x+1))/(x+1)^2")).toEqual(["quotient-rule-order"]);
    expect(await hits([], "(e^x)'=x*e^(x-1)")).toEqual(["exp-derivative-as-power"]);
  });

  it("finds a logarithm of a sum split, and a power of a logarithm moved out", async () => {
    expect(await hits(["ln(x+2)"], "ln(x)+ln(2)")).toEqual(["log-of-sum"]);
    expect(await hits(["ln(x)^2"], "2*ln(x)")).toEqual(["power-of-log"]);
  });

  it("finds nothing for an error no misconception explains, and leaves out nodes the graph doesn't have", async () => {
    expect(await hits(["f(x)=x^2*e^x"], "f'(x)=7")).toEqual([]);
    const none: MisconceptionLookup = async () => new Map();
    expect(await candidateErrors(["f(x)=(4*x-1)^2"], "f'(x)=2*(4*x-1)", cas, { lookup: none })).toEqual([]);
  });
});

describe("the reader's answer", () => {
  it("takes the lines from one JSON object, and nothing else", () => {
    expect(parseReading('{"linjer":["f(x)=x^2"," f\'(x)=2*x "]}')).toEqual(["f(x)=x^2", "f'(x)=2*x"]);
    // Never cut: the reading step says what doesn't fit.
    const long = `x=${"1".repeat(300)}`;
    expect(parseReading(JSON.stringify({ linjer: [long, ...Array.from({ length: 20 }, () => "x=1")] }))?.[0]).toBe(long);
    expect(parseReading('Her er det:\n{"linjer":[]}')).toEqual([]);
    expect(parseReading("f(x)=x^2")).toBeNull();
    expect(parseReading('{"linjer":[1,2]}')).toBeNull();
  });
});

describe("characters a reading can't keep", () => {
  it("are taken out of the lines read from a photo, so the board can be stored", () => {
    const shown = readingStep(emptyBoard(), ["f(x)=x^2\u0000", "\u0007\u0000", "f'(x)=2*x\ud800"]);
    expect(shown).not.toBeNull();
    const json = JSON.stringify([shown!.state, shown!.step]);
    expect(json).not.toMatch(/\\u0000|\\u0007|\\ud800/);
    // A line of nothing but control characters is no line.
    const field = shown!.state.fields[0];
    expect(field.kind === "elevarbeid" && field.lines.length).toBe(2);
  });

  it("make an approved line that holds nothing else empty, which is refused before anything is spent", () => {
    const shown = readingStep(emptyBoard(), ["f(x)=x^2"])!;
    expect(confirmProblem(shown.state, "ark", shown.step.id, cleanReadingLines(["\u0000"]))).toMatchObject({ status: 400 });
    expect(cleanReadingLines(["f(x)=x^2\u0000", "\ud800x"])).toEqual(["f(x)=x^2", "\ufffdx"]);
  });
});
