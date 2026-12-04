import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { getGiac, giacPath } from "@/lib/cas/giac";
import type { Cas } from "../cas";
import { parseStep } from "../lang";
import { answerGap } from "./answer";
import { describeBoard } from "./describe";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { boardView, emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

/** E2: the chain rule, where the gap asks for the inner derivative that code would show in the legend. */
describe.skipIf(!existsSync(giacPath()))("a derived role that is a gap's answer (real Giac)", () => {
  afterAll(() => getGiac().close());
  const cas = giacCas();
  const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
  const roles = { type: "roller", sett: { indre: "3*x^2" } };
  const gap = { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=e^(3*x^2)*□", fasit: "6*x" };

  async function step(state: BoardState, secrets: BoardSecrets, gjør: unknown[], si = "Hva blir den deriverte av $\\text{indre}$?") {
    const parsed = parseStep({ si, gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return executeStep(state, secrets, parsed.step, cas, { earlier: [], n: 1 });
  }
  const legend = (state: BoardState) => boardView(state).legend.map((e) => e.latex).join(" ");

  it("is left out of the legend and the guard while the gap is open, and shows once it is answered", async () => {
    const shown = await step(emptyBoard(), emptySecrets(), [work, roles, gap]);
    expect(shown.ok, shown.ok ? "" : shown.message).toBe(true);
    if (!shown.ok) return;
    expect(shown.state.roles.find((r) => r.name === "indre'")).toMatchObject({ added: true, held: true });
    expect(legend(shown.state)).toContain("indre");
    expect(legend(shown.state)).not.toMatch(/6/);
    // The tutor still sees it, marked.
    expect(describeBoard(shown.state, shown.secrets)).toContain("indre' = 6*x (lagt til av koden) (skjult for eleven til luka er besvart)");

    const key = shown.secrets.gaps.l.key!;
    const wrong = await answerGap(shown.state, shown.secrets, "l", "6", key, cas);
    expect(wrong.ok && wrong.state.roles.find((r) => r.name === "indre'")?.held).toBe(true);
    const right = await answerGap(shown.state, shown.secrets, "l", "6*x", key, cas);
    expect(right.ok).toBe(true);
    if (!right.ok) return;
    expect(right.verdict).toBe("ok");
    expect(right.state.roles.find((r) => r.name === "indre'")?.held).toBeUndefined();
    expect(legend(right.state)).toMatch(/6/);
    expect(right.step.ops.some((op) => op.op === "forklaring")).toBe(true);
  }, 30_000);

  it("stays held back when the CAS can't tell, while the gap is still open", async () => {
    const shown = await step(emptyBoard(), emptySecrets(), [work, roles, gap]);
    if (!shown.ok) throw new Error(shown.message);
    const failing: Cas = async () => ({ ok: false, message: "Giac svarte ikke" });
    const tried = await answerGap(shown.state, shown.secrets, "l", "6", shown.secrets.gaps.l.key!, failing);
    expect(tried.ok).toBe(true);
    if (!tried.ok) return;
    expect(tried.verdict).toBe("uavklart");
    expect(tried.state.roles.find((r) => r.name === "indre'")?.held).toBe(true);
    expect(legend(tried.state)).not.toMatch(/6/);
    expect(tried.step.ops.some((op) => op.op === "forklaring")).toBe(false);
  }, 30_000);

  it("is taken out of the legend when a later gap asks for it, and the gap is accepted (E2)", async () => {
    const first = await step(emptyBoard(), emptySecrets(), [work, roles], "Her er kjernen.");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(legend(first.state)).toMatch(/6/);
    // What the answer showed before (the legend) is no reason to refuse the gap: the role is held back from now on.
    const shownRoles = new Map([["indre'", ["6*x", "$\\text{indre}' = 6 x$"]]]);
    const parsed = parseStep({ si: "Hva blir den deriverte av $\\text{indre}$?", gjør: [gap] });
    if (!parsed.ok) throw new Error(parsed.message);
    const second = await executeStep(first.state, first.secrets, parsed.step, cas, { earlier: [], n: 2, shownTexts: ["Her er kjernen."], shownRoles });
    expect(second.ok, second.ok ? "" : second.message).toBe(true);
    if (!second.ok) return;
    expect(legend(second.state)).not.toMatch(/6/);
    expect(second.part.ops.find((op) => op.op === "forklaring")).toBeDefined();
    // Text the answer showed elsewhere still guards the gap.
    const said = await executeStep(first.state, first.secrets, parsed.step, cas, { earlier: [], n: 2, shownTexts: ["Den deriverte av kjernen er $6x$."], shownRoles });
    expect(said).toMatchObject({ ok: false, code: "lekk" });
  }, 30_000);

  it("leaves a role the gap doesn't ask for in the legend", async () => {
    const other = await step(emptyBoard(), emptySecrets(), [work, roles, { ...gap, uttrykk: "f'(x)=□", fasit: "6*x*e^(3*x^2)" }]);
    expect(other.ok, other.ok ? "" : other.message).toBe(true);
    if (other.ok) expect(legend(other.state)).toMatch(/6/);
  }, 30_000);
});
