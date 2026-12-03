import { describe, expect, it } from "vitest";
import { parseStep } from "../lang";
import { applyOps } from "../stream";
import { candidateErrors, type MisconceptionLookup } from "./candidates";
import { describeBoard } from "./describe";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { parseReading } from "./reading";
import { boardView, emptyBoard, emptySecrets } from "./state";
import { checkStudentLines, confirmReading, normaliseLine, previewReading, READING_FIELD, READING_SENTENCE, readingStep } from "./student-work";

const cas = giacCas();

/** The misconceptions as the knowledge graph names them (the real lookup reads kg_nodes). */
const lookup: MisconceptionLookup = async (ids) => new Map(ids.map((id) => [id, { label: `navn på ${id}`, summary: null }]));

const E1 = ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"];

async function read(lines: string[]) {
  const shown = await readingStep(emptyBoard(), lines, cas);
  if (!shown) throw new Error("nothing shown");
  return shown;
}

describe("the reading of a photo on the board", () => {
  it("puts the lines on the board unconfirmed, checks each with the CAS and rings the first that doesn't hold", async () => {
    const { state, step } = await read(E1);
    expect(step.si).toBe(READING_SENTENCE);
    const view = boardView(state);
    const field = view.fields[0];
    expect(field).toMatchObject({ kind: "elevarbeid", id: READING_FIELD, source: "bilde", confirmed: false });
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines.map((l) => l.check)).toEqual([null, "feil"]);
    expect(view.marks).toEqual([{ kind: "ring", id: "kode-ark", target: "ark.2", byCode: true }]);
    // The client rebuilds exactly the stored board from the step.
    expect(applyOps(boardView(emptyBoard()), step.ops)).toEqual(view);
    // The tutor reads that the reading is not confirmed.
    expect(describeBoard(state, emptySecrets())).toContain("avlesningen er ikke bekreftet");
  });

  it("starts the board afresh for a new photo: no earlier roles colour it, and no earlier gap stays open", async () => {
    const first = await read(E1);
    const roles = parseStep({ si: "Her er u og v.", gjør: [{ type: "roller", sett: { u: "x^2", v: "e^x" } }, { type: "luke", id: "l", i: "ark", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x" }] });
    if (!roles.ok) throw new Error(roles.message);
    const explained = await executeStep(first.state, emptySecrets(), roles.step, cas, { earlier: [], n: 1 });
    if (!explained.ok) throw new Error(explained.message);
    const again = await readingStep(explained.state, ["g(x)=x^2+1", "g'(x)=2*x"], cas);
    expect(again?.state.roles).toEqual([]);
    expect(again?.secrets).toEqual({ gaps: {} });
    expect(boardView(again!.state).legend).toEqual([]);
    expect(applyOps(explained.view, again!.step.ops)).toEqual(boardView(again!.state));
  });

  it("checks a derivative against the function given above it", async () => {
    const { lines } = await checkStudentLines("ark", ["f(x)=x^3-2*x", "f'(x)=3*x^2-2"], cas, []);
    expect(lines.map((l) => l.check)).toEqual([null, "ok"]);
  });

  it("keeps a line it can't read, unchecked, with the text as read for the student to fix", async () => {
    const { state } = await read(["f(x)=x^2", "f'(x)=2*x)(", "f'(x)=2*x"]);
    const field = boardView(state).fields[0];
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines[1]).toMatchObject({ kind: "tex", source: "f'(x)=2*x)(", check: null });
    // The line after it is checked against the last line that could be read.
    expect(field.lines[2].check).toBe("ok");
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

  it("previews corrected lines without storing anything, only while the reading is open", async () => {
    const { state } = await read(E1);
    const preview = await previewReading(state, "ark", ["f(x)=x^2*e^x", "f'(x)=2*x*e^x+x^2*e^x"], cas);
    expect(preview.ok && preview.field.kind === "elevarbeid" && preview.field.lines.map((l) => l.check)).toEqual([null, "ok"]);
    expect(preview.ok && preview.marks).toEqual([]);
    expect(await previewReading(state, "ark", [], cas)).toMatchObject({ ok: false, status: 400 });
    expect(await previewReading(state, "x", E1, cas)).toMatchObject({ ok: false, status: 409 });
    const confirmed = await confirmReading(state, emptySecrets(), "ark", E1, cas, lookup);
    if (!confirmed.ok) throw new Error(confirmed.message);
    expect(await previewReading(confirmed.state, "ark", E1, cas)).toMatchObject({ ok: false, status: 409 });
  });

  it("confirms the reading as approved, tells the tutor what code found, and the candidate errors", async () => {
    const { state } = await read(E1);
    const done = await confirmReading(state, emptySecrets(), "ark", E1, cas, lookup);
    if (!done.ok) throw new Error(done.message);
    expect(done.changed).toBe(false);
    expect(done.state.version).toBe(state.version + 1);
    const field = boardView(done.state).fields[0];
    expect(field).toMatchObject({ kind: "elevarbeid", confirmed: true });
    expect(applyOps(boardView(state), done.step.ops.filter((o) => o.op !== "uthev"))).toEqual(boardView(done.state));
    expect(done.block).toContain("bekreftet den uten endringer");
    expect(done.block).toContain("ark.2: f'(x)=2*x*e^x");
    expect(done.block).toContain("Første linje som ikke holder: ark.2");
    // E1: both u'·v' and u'·v give 2x·eˣ, since v' = v.
    expect(done.block).toContain("product-rule-as-product");
    expect(done.block).toContain("product-rule-one-term");
    expect(describeBoard(done.state, done.secrets)).toContain("eleven har bekreftet avlesningen");
  });

  it("tells the tutor when the student corrected the reading", async () => {
    const { state } = await read(["f(x)=x^2*e^x", "f'(x)=2*x+e^x"]);
    const done = await confirmReading(state, emptySecrets(), "ark", E1, cas, lookup);
    if (!done.ok) throw new Error(done.message);
    expect(done.changed).toBe(true);
    expect(done.block).toContain("etter å ha rettet den (avlest først: f(x)=x^2*e^x | f'(x)=2*x+e^x)");
  });

  it("doesn't let the tutor write the student's sheet over", async () => {
    const { state } = await read(E1);
    const step = parseStep({ si: "Her.", gjør: [{ type: "elevarbeid", id: "ark", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x+x^2*e^x"] }] });
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(state, emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    expect(out.ok).toBe(false);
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
    expect(parseReading('Her er det:\n{"linjer":[]}')).toEqual([]);
    expect(parseReading("f(x)=x^2")).toBeNull();
    expect(parseReading('{"linjer":[1,2]}')).toBeNull();
  });
});
