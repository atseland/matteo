import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { checkStep } from "../check";
import { parseStep } from "../lang";
import { answerGap } from "./answer";
import { describeBoard } from "./describe";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { boardView, emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

/** E3: a limit where substituting gives 0/0, which is the trigger to simplify first. */
describe.skipIf(!existsSync(giacPath()))("substitution judged by code, and the limit as a gap (real Giac)", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();

  async function step(state: BoardState, secrets: BoardSecrets, gjør: unknown[], n = 1) {
    const parsed = parseStep({ si: "Steget.", gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return executeStep(state, secrets, parsed.step, cas, { earlier: [], n });
  }
  const line = (state: BoardState, id: string) => {
    const f = boardView(state).fields.find((x) => x.id === id);
    return f && (f.kind === "utregning" || f.kind === "elevarbeid") ? f.lines : [];
  };

  it("writes the substitution, numerator and denominator apart, and calls 0/0 indeterminate", async () => {
    const out = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 2 }]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (!out.ok) return;
    const [l] = line(out.state, "s");
    expect(l.source).toBe("(2^2-4)/(2-2)=0/0");
    expect(l.align.rest).toMatch(/\\frac\{\\htmlData\{t=s\.1\.h\.n\}\{0\}\}\{\\htmlData\{t=s\.1\.h\.d\}\{0\}\}/);
    expect(l.fordi).toBe("ubestemt: forkort først");
    // Code computed it: the line gets no ✓ and is no step the next line is checked against.
    expect(l.check).toBeNull();
    // The tutor is told the case and the next move.
    const told = describeBoard(out.state, out.secrets);
    expect(told).toContain("0/0");
    expect(told).toMatch(/ubestemt/);
    expect(told).toContain("limit((x^2-4)/(x-2),x,2)=□");
    // A «Neste» stop comes before the next step.
    expect(out.stop).toBe("Forkort først");
  }, 30_000);

  it("says when substituting gives the limit, and when it gives a/0 (no finite limit)", async () => {
    const number = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 3 }]);
    if (!number.ok) throw new Error(number.message);
    expect(line(number.state, "s")[0].source).toBe("(3^2-4)/(3-2)=5");
    expect(describeBoard(number.state, number.secrets)).toMatch(/grenseverdien er 5/);
    expect(number.stop).toBeUndefined();

    const pole = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x+1)/(x-2)", mot: 2 }]);
    if (!pole.ok) throw new Error(pole.message);
    expect(line(pole.state, "s")[0].source).toBe("(2+1)/(2-2)=3/0");
    expect(line(pole.state, "s")[0].fordi).toBe("ingen endelig grenseverdi");
    expect(describeBoard(pole.state, pole.secrets)).toMatch(/loddrett asymptote x = 2/);
  }, 30_000);

  it("takes ∞/∞ at infinity", async () => {
    const out = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x^2+1)/(2*x^2-3)", mot: "inf" }]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (!out.ok) return;
    const [l] = line(out.state, "s");
    expect(l.source).toBe("limit(x^2+1,x,inf)/limit(2*x^2-3,x,inf)=inf/inf");
    expect(l.fordi).toBe("ubestemt: forenkle først");
    expect(describeBoard(out.state, out.secrets)).toMatch(/∞\/∞/);
    expect(out.stop).toBe("Forenkle først");
  }, 30_000);

  it("refuses what isn't a substitution in x", async () => {
    const constant = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "2+3", mot: 2 }]);
    expect(constant).toMatchObject({ ok: false });
    const relation = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "x^2=4", mot: 2 }]);
    expect(relation).toMatchObject({ ok: false });
  }, 30_000);

  it("asks for the limit in a gap whose fasit code computes, typeset as lim, and checks the answer", async () => {
    const calc = {
      type: "utregning",
      id: "r",
      linjer: ["(x^2-4)/(x-2)", "=((x-2)*(x+2))/(x-2)", "=x+2"],
    };
    const gap = { type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-4)/(x-2),x,2)=□", svar: true };
    const out = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 2 }, calc, gap]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (!out.ok) return;
    expect(out.secrets.gaps.l.fasit).toBe("4");
    const lines = line(out.state, "r");
    expect(lines.map((l) => l.check)).toEqual([null, "ok", "ok", null]);
    expect(lines[3].align.lhs).toMatch(/^\\htmlData\{t=r\.4\.v\}\{\\lim_\{x\\to /);
    const key = out.secrets.gaps.l.key!;
    const wrong = await answerGap(out.state, out.secrets, "l", "2", key, cas);
    expect(wrong.ok && wrong.verdict).toBe("feil");
    const right = await answerGap(out.state, out.secrets, "l", "4", key, cas);
    expect(right.ok && right.verdict).toBe("ok");
  }, 60_000);

  it("refuses a limit gap whose fasit the tutor got wrong, or whose limit isn't finite", async () => {
    const calc = { type: "utregning", id: "r", linjer: ["(x^2-4)/(x-2)", "=x+2"] };
    const wrong = await step(emptyBoard(), emptySecrets(), [calc, { type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-4)/(x-2),x,2)=□", fasit: "5" }]);
    expect(wrong).toMatchObject({ ok: false });
    const pole = await step(emptyBoard(), emptySecrets(), [{ type: "utregning", id: "r", linjer: ["(x+1)/(x-2)"] }, { type: "luke", id: "l", i: "r", uttrykk: "limit((x+1)/(x-2),x,2)=□" }]);
    expect(pole).toMatchObject({ ok: false });
    if (!pole.ok) expect(pole.message).toMatch(/endelig/);
  }, 60_000);

  it("checks a limit line on its own value", async () => {
    expect((await checkStep("=x+2", "limit((x^2-4)/(x-2),x,2)=4", cas)).status).toBe("ok");
    expect((await checkStep(null, "limit((x^2-4)/(x-2),x,2)=5", cas)).status).toBe("feil");
  }, 30_000);
  it("stores and shows a fractional limit exactly, so the gap can be answered (review 1)", async () => {
    const gap = await step(emptyBoard(), emptySecrets(), [
      { type: "utregning", id: "r", linjer: ["x+1/2"] },
      { type: "luke", id: "l", i: "r", uttrykk: "limit(x+1/2,x,2)=□", svar: true },
    ]);
    expect(gap.ok, gap.ok ? "" : gap.message).toBe(true);
    if (!gap.ok) return;
    expect(gap.secrets.gaps.l.fasit).toBe("5/2");
    const key = gap.secrets.gaps.l.key!;
    for (const answer of ["5/2", "2.5"]) expect(await answerGap(gap.state, gap.secrets, "l", answer, key, cas)).toMatchObject({ ok: true, verdict: "ok" });
    const direct = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "x/(x+1)", mot: 1 }]);
    expect(direct.ok, direct.ok ? "" : direct.message).toBe(true);
    if (!direct.ok) return;
    expect(line(direct.state, "s")[0].source).toBe("1/(1+1)=1/2");
    expect(describeBoard(direct.state, direct.secrets)).toMatch(/grenseverdien er 1\/2,/);
  }, 60_000);

  it("never claims a limit from a value where the one-sided limits differ, nor shows a value at a hole (review 2)", async () => {
    const jump = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "floor(x)", mot: 0 }]);
    expect(jump.ok, jump.ok ? "" : jump.message).toBe(true);
    if (!jump.ok) return;
    const told = describeBoard(jump.state, jump.secrets);
    expect(told).not.toMatch(/grenseverdien er 0/);
    expect(told).toMatch(/ikke avgjort/);
    expect(line(jump.state, "s")[0].fordi).toBe("ikke avgjort");
    // (x−2)/(x−2) is undefined at 2 even though Giac would cancel it to 1 first.
    const hole = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "((x-2)/(x-2))^2", mot: 2 }]);
    expect(hole).toMatchObject({ ok: false });
    if (!hole.ok) expect(hole.message).toMatch(/ikke definert/);
    // A pole is still a pole: both one-sided limits are infinite.
    const pole = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "(x+1)/(x-2)", mot: 2 }]);
    expect(pole.ok && line(pole.state, "s")[0].fordi).toBe("ingen endelig grenseverdi");
  }, 60_000);

  it("ties every limit gap to the substitution made last, whatever fasit it has and wherever that field stands (review 5)", async () => {
    const start = await step(emptyBoard(), emptySecrets(), [
      { type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 2 },
      { type: "utregning", id: "r", linjer: ["(x^2-4)/(x-2)", "=x+2"] },
    ]);
    if (!start.ok) throw new Error(start.message);
    // A fasit the tutor gives doesn't take the gap past the check.
    const given = await step(start.state, start.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit(x^2,x,3)=□", fasit: "9", svar: true }], 2);
    expect(given).toMatchObject({ ok: false });
    if (!given.ok) expect(given.message).toMatch(/innsettingen/);
    // Nor does a side the substitution didn't take.
    const side = await step(start.state, start.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-4)/(x-2),x,2,1)=□", svar: true }], 2);
    expect(side).toMatchObject({ ok: false });

    // Two substitutions, then the first field is made again for a new limit: that one is the active one, though the
    // other field stands after it.
    const two = await step(emptyBoard(), emptySecrets(), [
      { type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 2 },
      { type: "innsetting", id: "t", uttrykk: "(x^2-9)/(x-3)", mot: 3 },
    ]);
    if (!two.ok) throw new Error(two.message);
    const again = await step(two.state, two.secrets, [
      { type: "innsetting", id: "s", uttrykk: "(x^2-1)/(x-1)", mot: 1 },
      { type: "utregning", id: "r", linjer: ["(x^2-1)/(x-1)", "=x+1"] },
    ], 2);
    if (!again.ok) throw new Error(again.message);
    // The tutor is told to ask for the limit only of the active one.
    const told = describeBoard(again.state, again.secrets);
    expect(told).toContain("limit((x^2-1)/(x-1),x,1)=□");
    expect(told).not.toContain("limit((x^2-9)/(x-3),x,3)=□");
    const old = await step(again.state, again.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-9)/(x-3),x,3)=□", svar: true }], 3);
    expect(old).toMatchObject({ ok: false });
    const now = await step(again.state, again.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-1)/(x-1),x,1)=□", svar: true }], 3);
    expect(now.ok, now.ok ? "" : now.message).toBe(true);
  }, 90_000);

  it("claims no limit where the expression isn't real on both sides of the point, though Giac gives one (review 5)", async () => {
    // sqrt(−x²) is defined only at 0 itself: Giac's one-sided limits are both 0, but there is no limit in the reals.
    const lone = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "sqrt(-x^2)", mot: 0 }]);
    expect(lone.ok, lone.ok ? "" : lone.message).toBe(true);
    if (!lone.ok) return;
    expect(line(lone.state, "s")[0].fordi).toBe("ikke avgjort");
    expect(describeBoard(lone.state, lone.secrets)).not.toMatch(/grenseverdien er 0/);
    // Nor does code compute a fasit for it in a limit gap.
    const gap = await step(emptyBoard(), emptySecrets(), [
      { type: "utregning", id: "r", linjer: ["sqrt(-x^2)"] },
      { type: "luke", id: "l", i: "r", uttrykk: "limit(sqrt(-x^2),x,0)=□" },
    ]);
    expect(gap).toMatchObject({ ok: false });
    // A limit that exists keeps its value.
    const fine = await step(emptyBoard(), emptySecrets(), [{ type: "innsetting", id: "s", uttrykk: "sqrt(x+4)", mot: 0 }]);
    expect(fine.ok && line(fine.state, "s")[0].fordi).toBe("kan settes rett inn");
  }, 60_000);

  it("ties a limit gap to the substitution on the board: same point, an expression the CAS shows is the same (review 4)", async () => {
    const start = await step(emptyBoard(), emptySecrets(), [
      { type: "innsetting", id: "s", uttrykk: "(x^2-4)/(x-2)", mot: 2 },
      { type: "utregning", id: "r", linjer: ["(x^2-4)/(x-2)", "=x+2"] },
    ]);
    if (!start.ok) throw new Error(start.message);
    const other = await step(start.state, start.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit(x^2,x,3)=□", svar: true }], 2);
    expect(other).toMatchObject({ ok: false });
    if (!other.ok) expect(other.message).toMatch(/innsettingen/);
    const point = await step(start.state, start.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit((x^2-4)/(x-2),x,3)=□", svar: true }], 2);
    expect(point).toMatchObject({ ok: false });
    const same = await step(start.state, start.secrets, [{ type: "luke", id: "l", i: "r", uttrykk: "limit(x+2,x,2)=□", svar: true }], 2);
    expect(same.ok, same.ok ? "" : same.message).toBe(true);
  }, 60_000);
});
