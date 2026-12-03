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

describe("an answer in a gap", () => {
  it("writes a right answer into its line with the ✓, and closes the gap", async () => {
    const board = await withGap();
    const result = await answerGap(board.state, board.secrets, "l", "x*2", board.state.version, cas);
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

  it("rings a wrong answer in the focus colour with «holder ikke», tells the tutor, and keeps guarding the fasit", async () => {
    const board = await withGap();
    const result = await answerGap(board.state, board.secrets, "l", "2*x^2", board.state.version, cas);
    if (!result.ok) throw new Error(result.message);
    expect(result.verdict).toBe("feil");
    // Not solved: the tutor still may not give the answer away.
    expect(result.secrets.gaps.l.answered).toBeFalsy();
    expect(await leakProblem(["Svaret er $2x$."], result.state, result.secrets, cas)).not.toBeNull();
    expect(result.state.marks).toEqual([{ kind: "ring", id: expect.stringMatching(/^m\d+$/), target: "r.2", text: "holder ikke", byCode: true }]);
    expect(describeBoard(result.state, result.secrets)).toContain("holder ikke");
    expect(describeBoard(result.state, result.secrets)).not.toContain("åpen");
  });

  it("checks the filled-in line against the line before when the gap has no fasit", async () => {
    const board = await withGap(false);
    const result = await answerGap(board.state, board.secrets, "l", "2*x", board.state.version, cas);
    expect(result.ok && result.verdict).toBe("ok");
  });

  it("turns away a closed or unknown gap and an answer it can't read, and changes nothing", async () => {
    const board = await withGap();
    const first = await answerGap(board.state, board.secrets, "l", "2*x", board.state.version, cas);
    if (!first.ok) throw new Error(first.message);
    expect(await answerGap(first.state, first.secrets, "l", "2*x", first.state.version, cas)).toMatchObject({ ok: false, reason: "lukket" });
    expect(await answerGap(board.state, board.secrets, "nope", "2*x", board.state.version, cas)).toMatchObject({ ok: false, reason: "lukket" });
    expect(await answerGap(board.state, board.secrets, "l", "2*x)(", board.state.version, cas)).toMatchObject({ ok: false, reason: "uleselig" });
    expect(await answerGap(board.state, board.secrets, "l", "□", board.state.version, cas)).toMatchObject({ ok: false, reason: "uleselig" });
    // Answered on a board that has moved on since (another device replaced the field, and the gap's id with it).
    expect(await answerGap(board.state, board.secrets, "l", "2*x", board.state.version - 1, cas)).toMatchObject({ ok: false, reason: "endret" });
    expect(board.secrets.gaps.l.answered).toBeUndefined();
  });
});
