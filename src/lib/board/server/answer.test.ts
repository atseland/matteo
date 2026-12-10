import { describe, expect, it } from "vitest";
import { parseStep } from "../lang";
import { applyOps } from "../stream";
import { answerGap, describeGapAnswer } from "./answer";
import { describeBoard } from "./describe";
import { executeStep, leakProblem } from "./executor";
import { giacCas } from "./giac";
import { boardView, emptyBoard, emptySecrets } from "./state";

const cas = giacCas();

/** A board with f(x) = x^2 and the gap f'(x) = □ (fasit 2x), as the tutor would write it. */
async function withGap(fasit = true) {
  const step = parseStep(
    JSON.parse(`{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□"${fasit ? ',"fasit":"2*x"' : ""}}]}`)
  );
  if (!step.ok) throw new Error(step.message);
  const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
  if (!out.ok) throw new Error(out.message);
  return out;
}

/** The gap's instance as the student's board shows it: the key on the gap's line. */
function keyOf(board: { state: Parameters<typeof boardView>[0] }) {
  const line = boardView(board.state)
    .fields.flatMap((f) => ("lines" in f ? f.lines : []))
    .find((l) => l.gap);
  return line?.gapKey ?? "";
}

describe("an answer in a gap", () => {
  it("writes a right answer into its line with the ✓, and closes the gap", async () => {
    const board = await withGap();
    const result = await answerGap(board.state, board.secrets, "l", "x*2", keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("ok");
    expect(result.secrets.gaps.l.answered).toBe(true);
    const line = boardView(result.state).fields[0];
    expect(line.kind === "utregning" && line.lines[1]).toMatchObject({ id: "r.2", role: "elev", check: "ok" });
    expect(line.kind === "utregning" && line.lines[1].gap).toBeUndefined();
    expect(result.state.marks).toEqual([]);
    // The step rebuilds the board the client draws, and glows the line; code says no sentence.
    expect(applyOps(boardView(board.state), result.step.ops)).toEqual(boardView(result.state));
    expect(result.step).toMatchObject({ version: board.state.version + 1, si: "" });
    expect(result.step.ops.at(-1)).toEqual({ op: "uthev", target: "r.2" });
    expect(describeGapAnswer("l", result.answer, result.verdict)).toBe("[Luka l: eleven skrev x*2; CAS: lik fasit]");
  });

  it("takes the hint by the line away once the line is solved, and keeps it while it isn't (smoke 4)", async () => {
    const board = await withGap();
    const hint = parseStep({
      si: "Et hint.",
      gjør: [
        { type: "lapp", mål: "r.2", tekst: "bruk potensregelen" },
        { type: "notat", id: "m", tekst: "potensregelen", ved: "r.2" },
        { type: "lapp", mål: "r.1", tekst: "dette er gitt" },
      ],
    });
    if (!hint.ok) throw new Error(hint.message);
    const hinted = await executeStep(board.state, board.secrets, hint.step, cas, { earlier: [], n: 2 });
    if (!hinted.ok) throw new Error(hinted.message);
    expect(hinted.state.marks.filter((m) => m.kind === "lapp")).toHaveLength(2);
    const wrong = await answerGap(hinted.state, hinted.secrets, "l", "x", keyOf(hinted), cas);
    if (!wrong.ok) throw new Error(wrong.message);
    expect(wrong.state.marks.filter((m) => m.kind === "lapp")).toHaveLength(2);
    expect(wrong.state.fields.some((f) => f.id === "m")).toBe(true);
    const right = await answerGap(hinted.state, hinted.secrets, "l", "2*x", keyOf(hinted), cas);
    if (!right.ok) throw new Error(right.message);
    // Only the hint on the solved line goes; one on another line stays.
    expect(right.state.marks.filter((m) => m.kind === "lapp").map((m) => m.kind === "lapp" && m.target)).toEqual(["r.1"]);
    expect(right.state.fields.some((f) => f.id === "m")).toBe(false);
    expect(applyOps(boardView(hinted.state), right.step.ops)).toEqual(boardView(right.state));
  });

  it("keeps a wrong answer's gap open to answer again, shows the attempt beside it, and keeps guarding the fasit", async () => {
    const board = await withGap();
    const key = keyOf(board);
    const result = await answerGap(board.state, board.secrets, "l", "2*x^2", key, cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("feil");
    // Not solved: the tutor still may not give the answer away.
    expect(result.secrets.gaps.l.answered).toBeFalsy();
    expect(await leakProblem(["Svaret er $2x$."], result.state, result.secrets, cas)).not.toBeNull();
    // The gap stands as it was, with the attempt beside it; nothing is ringed in red or otherwise.
    const field = boardView(result.state).fields[0];
    const line = field.kind === "utregning" ? field.lines[1] : null;
    expect(line).toMatchObject({ id: "r.2", gap: "l", gapKey: key, attempt: { latex: "2 x^{2}", check: "feil" } });
    expect(result.state.marks).toEqual([]);
    expect(describeBoard(result.state, result.secrets)).toContain("holder ikke");
    expect(describeBoard(result.state, result.secrets)).toContain("åpen");
    expect(applyOps(boardView(board.state), result.step.ops)).toEqual(boardView(result.state));
    // And the student can answer again, in the same gap.
    const again = await answerGap(result.state, result.secrets, "l", "2*x", key, cas);
    expect(again.ok && again.verdict).toBe("ok");
  });

  it("checks the filled-in line against the line before when the gap has no fasit", async () => {
    const board = await withGap(false);
    const result = await answerGap(board.state, board.secrets, "l", "2*x", keyOf(board), cas);
    expect(result.ok && result.verdict).toBe("ok");
  });

  it("turns away a closed or unknown gap and an answer it can't read, and changes nothing", async () => {
    const board = await withGap();
    const first = await answerGap(board.state, board.secrets, "l", "2*x", keyOf(board), cas);
    if (!first.ok) throw new Error(first.message);
    expect(await answerGap(first.state, first.secrets, "l", "2*x", keyOf(first), cas)).toMatchObject({ ok: false, reason: "lukket" });
    expect(await answerGap(board.state, board.secrets, "nope", "2*x", keyOf(board), cas)).toMatchObject({ ok: false, reason: "lukket" });
    expect(await answerGap(board.state, board.secrets, "l", "2*x)(", keyOf(board), cas)).toMatchObject({ ok: false, reason: "uleselig" });
    expect(await answerGap(board.state, board.secrets, "l", "□", keyOf(board), cas)).toMatchObject({ ok: false, reason: "uleselig" });
    // Answered in a gap that has been replaced since (another device made a new one with the same id).
    expect(await answerGap(board.state, board.secrets, "l", "2*x", "an-old-gap", cas)).toMatchObject({ ok: false, reason: "endret" });
    expect(await answerGap(board.state, board.secrets, "l", "2*x", "", cas)).toMatchObject({ ok: false, reason: "endret" });
    expect(board.secrets.gaps.l.answered).toBeUndefined();
  });
});

/** E2: f(x) = e^(3x²) and the gap for all of f′(x), while the tutor's sentence asks about the exponent's derivative. */
async function e2() {
  const step = parseStep({
    si: "Hva blir den deriverte?",
    gjør: [
      { type: "utregning", id: "r", linjer: ["f(x)=e^(3*x^2)"] },
      { type: "luke", id: "l", i: "r", uttrykk: "f'(x)=□", fasit: "6*x*e^(3*x^2)" },
    ],
  });
  if (!step.ok) throw new Error(step.message);
  const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
  if (!out.ok) throw new Error(out.message);
  return out;
}

describe("an answer that is a part of what the gap asks for", () => {
  it.each([
    ["a factor of the fasit", "6x", true],
    ["another factor", "e^(3x^2)", true],
    ["a factor in another form", "x*6", true],
    ["something that isn't in the fasit", "3x^2", false],
    ["a wrong factor", "7x", false],
    ["a bare number", "6", false],
  ])("is told to the tutor when it is %s (%s)", async (_, typed, part) => {
    const board = await e2();
    const result = await answerGap(board.state, board.secrets, "l", typed, keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("feil");
    expect(result.part).toBe(part);
    const said = describeGapAnswer("l", result.typed, result.verdict, false, result.part);
    if (part) expect(said).toContain("en del av svaret");
    else expect(said).not.toContain("del av");
  }, 30_000);

  it("is never said of a right answer", async () => {
    const board = await e2();
    const result = await answerGap(board.state, board.secrets, "l", "6x*e^(3x^2)", keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("ok");
    expect(result.part).toBe(false);
  }, 30_000);
});

/** E1: the student's two lines, the product rule, and the gap for the missing term (not the task's answer gap). */
async function e1() {
  const step = parseStep({
    si: "Her er arbeidet ditt og regelen.",
    gjør: [
      { type: "elevarbeid", id: "e", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"] },
      { type: "roller", sett: { u: "x^2", v: "e^x" } },
      { type: "utregning", id: "r", plass: "høyre", linjer: [{ uttrykk: "(u*v)'=u'*v+u*v'", rolle: "regel" }] },
      { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x" },
    ],
  });
  if (!step.ok) throw new Error(step.message);
  const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
  if (!out.ok) throw new Error(out.message);
  return out;
}

const gapLine = (state: Parameters<typeof boardView>[0]) =>
  boardView(state)
    .fields.flatMap((f) => ("lines" in f ? f.lines : []))
    .find((l) => l.id === "e.3");

describe("an answer to a gap in any sensible form", () => {
  it.each([
    ["the fragment", "x^2e^x"],
    ["the whole right side", "2xe^x + x²e^x"],
    ["the whole equation", "f'(x) = 2x·e^x + x^2·e^x"],
    ["the equation from «=»", "= x^2*e^x + 2*x*e^x"],
  ])("accepts %s, and keeps the line's own form", async (_, typed) => {
    const board = await e1();
    const result = await answerGap(board.state, board.secrets, "l", typed, keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("ok");
    expect(result.secrets.gaps.l.answered).toBe(true);
    expect(gapLine(result.state)).toMatchObject({ source: "f'(x)=2*x*e^x+(x^2*e^x)", role: "elev", check: "ok" });
  }, 30_000);

  it("accepts the whole side in another form, decided by the CAS, and writes it as the student did", async () => {
    const board = await e1();
    const result = await answerGap(board.state, board.secrets, "l", "f'(x)=e^x(2x+x^2)", keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("ok");
    expect(gapLine(result.state)).toMatchObject({ source: "f'(x)=e^x*(2*x+x^2)", check: "ok" });
  }, 30_000);

  it.each([["a word the maths mode read as letters", "j*a"], ["a factorial written as a number", "3!"]])(
    "doesn't grade %s as something else",
    async (_, typed) => {
      const board = await e1();
      const result = await answerGap(board.state, board.secrets, "l", typed, keyOf(board), cas);
      if (typed === "j*a") expect(result).toMatchObject({ ok: false, reason: "uleselig" });
      else if (result.ok) expect(result.typed).toBe("3!");
      expect(board.secrets.gaps.l.answered).toBeFalsy();
    },
    30_000
  );

  it("gives the verdict on the fragment when no reading holds", async () => {
    const board = await e1();
    const result = await answerGap(board.state, board.secrets, "l", "2xe^x+xe^x", keyOf(board), cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("feil");
    expect(result.answer).toBe("x*e^x");
    expect(gapLine(result.state)).toMatchObject({ gap: "l", attempt: { check: "feil" } });
  }, 30_000);

  it("checks a whole side against the line before when the gap has no fasit", async () => {
    const board = await withGap(false);
    const result = await answerGap(board.state, board.secrets, "l", "f'(x) = 2x", keyOf(board), cas);
    expect(result.ok && result.verdict).toBe("ok");
  });

  it("turns away an equation with another left side as unreadable", async () => {
    const board = await e1();
    expect(await answerGap(board.state, board.secrets, "l", "g(x)=x^2*e^x", keyOf(board), cas)).toMatchObject({ ok: false, reason: "uleselig" });
  });
});

describe("a gap's answer drawn on a graph", () => {
  const graphWithPoint = (x: number | string) =>
    `{"si":"Løs likningen.","gjør":[{"type":"utregning","id":"r","linjer":["2*x=8"]},{"type":"luke","id":"l","i":"r","uttrykk":"x=□","fasit":"4"},{"type":"graf","id":"g","x":[-1,6]},{"type":"funksjon","id":"f","uttrykk":"x^2"},{"type":"punkt","id":"P","x":${JSON.stringify(x)},"på":"f"}]}`;

  it("is refused: the graph reads the point's coordinates aloud", async () => {
    const step = parseStep(JSON.parse(graphWithPoint(4)));
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    expect(out).toMatchObject({ ok: false, code: "lekk" });
  }, 30_000);

  it("is left alone when the point is somewhere else", async () => {
    const step = parseStep(JSON.parse(graphWithPoint(1)));
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
  }, 30_000);
});
