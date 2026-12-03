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
  const field = boardView(board.state).fields.find((f) => f.kind === "utregning");
  const line = field?.kind === "utregning" ? field.lines.find((l) => l.gap) : undefined;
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
