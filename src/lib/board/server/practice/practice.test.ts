import { describe, expect, it } from "vitest";
import { parseStep } from "../../lang";
import { answerGap } from "../answer";
import { executeStep } from "../executor";
import { giacCas } from "../giac";
import { boardView, emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "../state";
import { detectTemplate } from "./detect";
import type { PracticeHistory } from "./history";
import { buildPractice, offerFor, practiceOffer, taskClosed, TEMPLATE_IDS } from "./index";
import type { Level, Rng } from "./templates";

const cas = giacCas();
const none: PracticeHistory = { tasks: [], verdicts: [] };

/** A board after the tutor's steps (as the extension would run them). */
async function board(...steps: object[]): Promise<{ board: BoardState; secrets: BoardSecrets }> {
  let state = emptyBoard();
  let secrets = emptySecrets();
  for (const [i, raw] of steps.entries()) {
    const step = parseStep(raw);
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(state, secrets, step.step, cas, { earlier: [], n: i + 1 });
    if (!out.ok) throw new Error(out.message);
    ({ state, secrets } = out);
  }
  return { board: state, secrets };
}

/** The key of the open gap as the student's board shows it. */
const gapKey = (state: BoardState, gap = "l") =>
  boardView(state)
    .fields.flatMap((f) => ("lines" in f ? f.lines : []))
    .find((l) => l.gap === gap)?.gapKey ?? "";

/** E1: the student's two lines, the product rule with the roles, and the gap for the missing term. */
const e1 = () =>
  board({
    si: "Her er arbeidet ditt og regelen.",
    gjør: [
      { type: "elevarbeid", id: "e", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"] },
      { type: "roller", sett: { u: "x^2", v: "e^x" } },
      { type: "utregning", id: "r", plass: "høyre", linjer: [{ uttrykk: "(u*v)'=u'*v+u*v'", rolle: "regel" }] },
      { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x" },
    ],
  });

describe("the practice templates", () => {
  it.each(TEMPLATE_IDS)("%s makes a task at every level that the board's executor accepts, with the gap's fasit guarded", async (template) => {
    for (const level of [1, 2, 3] as Level[]) {
      const made = await buildPractice({ board: emptyBoard(), secrets: emptySecrets() }, { template, level }, "lignende", none, cas);
      if (!made.ok) throw new Error(`${template} ${level}: ${made.message}`);
      expect(made.ui).toMatchObject({ kind: "oving", template, level });
      // The task, the working area and one open gap with a fasit, as a sub-goal of its own.
      expect(made.step.overskrift).toBe("Ny oppgave");
      const view = boardView(made.state);
      expect(view.fields.find((f) => f.kind === "oppgave")).toMatchObject({ text: made.ui.task });
      expect(Object.values(made.secrets.gaps)).toEqual([expect.objectContaining({ fasit: expect.any(String), field: "r" })]);
      // The fasit is only in the secrets (the executor's guard has checked that no text on the board gives it away).
      expect(JSON.stringify(view)).not.toContain("fasit");
    }
  });

  it("never gives the same variant twice in a conversation, nor the task just finished", async () => {
    // A draw that always picks the first option: the first variant is x^2·eˣ, which E1 just finished.
    const first: Rng = () => 0;
    const finished = await e1();
    const made = await buildPractice(finished, { template: "produkt-exp", level: 1 }, "lignende", none, cas, first);
    // With the first option only, every draw is x^2·eˣ: nothing new can be made, and it says so.
    expect(made.ok).toBe(false);
    let n = 0;
    const turns: Rng = (k) => n++ % k;
    const again = await buildPractice(finished, { template: "produkt-exp", level: 1 }, "lignende", none, cas, turns);
    if (!again.ok) throw new Error(again.message);
    expect(again.ui.key).not.toBe("x^2*e^x");
    // On a fresh board: the student's work and the rule of the task before are gone.
    expect(boardView(again.state).fields.map((f) => f.kind)).toEqual(["oppgave", "utregning"]);
    expect(again.step.ops).toEqual(expect.arrayContaining([{ op: "fjern", id: "e" }]));
    const third = await buildPractice(finished, { template: "produkt-exp", level: 1 }, "lignende", { tasks: [again.ui], verdicts: [] }, cas, turns);
    if (!third.ok) throw new Error(third.message);
    expect(third.ui.key).not.toBe(again.ui.key);
  });

  it("makes «Litt vanskeligere» one level up, never past the last", async () => {
    const empty = { board: emptyBoard(), secrets: emptySecrets() };
    const harder = await buildPractice(empty, { template: "kjerne-exp", level: 1 }, "vanskeligere", none, cas);
    expect(harder.ok && harder.ui.level).toBe(2);
    const top = await buildPractice(empty, { template: "kjerne-exp", level: 3 }, "vanskeligere", none, cas);
    expect(top.ok && top.ui.level).toBe(3);
  });
});

describe("the template of a finished task", () => {
  it("is read from the rule line, the roles and the function (E1: the product rule with eˣ)", async () => {
    expect(detectTemplate((await e1()).board)).toEqual({ template: "produkt-exp", key: "x^2*e^x" });
  });

  it("is read from the fields: a graph with a hole is a limit, a sign chart is a sign chart", async () => {
    const limit = await board({
      si: "Grafen har et hull.",
      gjør: [
        { type: "graf", id: "g", x: [0, 4] },
        { type: "funksjon", id: "f", uttrykk: "(x^2-4)/(x-2)" },
        { type: "hull", id: "H", kurve: "f", x: 2 },
      ],
    });
    expect(detectTemplate(limit.board)).toEqual({ template: "grense-hull", key: "(x^2-4)/(x-2)" });
    const signs = await board({ si: "Fortegnslinja.", gjør: [{ type: "fortegnslinje", id: "fl", uttrykk: "3*x^2-3", navn: "f'(x)" }] });
    expect(detectTemplate(signs.board)?.template).toBe("fortegnslinje");
  });

  it("is read from the shape of the function or the equation when there is no rule line", async () => {
    const chain = await board({ si: "Arbeidet ditt.", gjør: [{ type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] }] });
    expect(detectTemplate(chain.board)).toEqual({ template: "kjerne-exp", key: "e^(3*x^2)" });
    const equation = await board({ si: "Likningen.", gjør: [{ type: "utregning", id: "r", linjer: ["e^(2*x)=5", { uttrykk: "2*x=ln(5)", fordi: "ln på begge sider" }] }] });
    expect(detectTemplate(equation.board)).toEqual({ template: "eksp-likning", key: "e^(2*x)=5" });
  });

  it("is none when nothing fits (vectors): then nothing is offered", async () => {
    const vectors = await board({ si: "Summen.", gjør: [{ type: "graf", id: "g", x: [-1, 5] }, { type: "vektor", id: "u", fra: [0, 0], til: [2, 1] }] });
    expect(detectTemplate(vectors.board)).toBeNull();
    expect(practiceOffer(vectors.board, { tasks: [], verdicts: ["ok", "ok"] })).toBeNull();
  });
});

describe("the offer after a finished task", () => {
  it("offers a task like it, and a harder one only after two right answers in a row", async () => {
    const finished = await e1();
    const answered = await answerGap(finished.board, finished.secrets, "l", "x^2*e^x", gapKey(finished.board), cas);
    if (!answered.ok) throw new Error(answered.message);
    expect(taskClosed(answered.secrets)).toBe(true);
    expect(practiceOffer(answered.state, { tasks: [], verdicts: ["feil", "ok"] })).toMatchObject({ kind: "ovelse", template: "produkt-exp", level: 1, options: ["lignende"] });
    expect(practiceOffer(answered.state, { tasks: [], verdicts: ["ok", "ok"] })?.options).toEqual(["lignende", "vanskeligere"]);
  });

  it("knows a practice task code gave by its text, with its level, and closes it like any task", async () => {
    const made = await buildPractice(await e1(), { template: "kjerne-ln", level: 2 }, "lignende", none, cas);
    if (!made.ok) throw new Error(made.message);
    expect(taskClosed(made.secrets)).toBe(false);
    const answered = await answerGap(made.state, made.secrets, "l", made.secrets.gaps.l.fasit!, gapKey(made.state), cas);
    if (!answered.ok) throw new Error(answered.message);
    expect(answered.verdict).toBe("ok");
    expect(taskClosed(answered.secrets)).toBe(true);
    const offer = practiceOffer(answered.state, { tasks: [made.ui], verdicts: ["ok", "ok"] });
    expect(offer).toMatchObject({ template: "kjerne-ln", level: 2, options: ["lignende", "vanskeligere"] });
  });

  it("is taken only by its own id, with a choice it offers", () => {
    const offer = { kind: "ovelse" as const, id: "6f1d1b5e-9a77-4d8f-9a55-0a5e8a2b2c10", template: "kvotient", level: 1, options: ["lignende" as const] };
    expect(offerFor([offer], offer.id, "lignende")).toEqual(offer);
    expect(offerFor([offer], offer.id, "vanskeligere")).toBeNull();
    expect(offerFor([offer], "9b2e8d3c-1f4a-4b6e-8c7d-2a1b3c4d5e6f", "lignende")).toBeNull();
    expect(offerFor([{ ...offer, template: "ukjent" }], offer.id, "lignende")).toBeNull();
  });
});
