import { describe, expect, it } from "vitest";
import { parseStep } from "../../lang";
import { answerGap, chatGapAnswer } from "../answer";
import { executeStep } from "../executor";
import { giacCas } from "../giac";
import { boardView, emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "../state";
import { detectTemplate } from "./detect";
import type { PracticeHistory } from "./history";
import { giac } from "../../cas";
import { casBudget, OVER_BUDGET } from "../budget";
import { buildPractice, offerCas, offerFor, practiceOffer, taskClosed, TEMPLATE_IDS } from "./index";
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

function parseStepOk(raw: object) {
  const step = parseStep(raw);
  if (!step.ok) throw new Error(step.message);
  return step.step;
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
      { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x", svar: true },
    ],
  });

/** E1 with the student's missing term answered right: the task is done. */
async function e1Answered() {
  const finished = await e1();
  const answered = await answerGap(finished.board, finished.secrets, "l", "x^2*e^x", gapKey(finished.board), cas);
  if (!answered.ok) throw new Error(answered.message);
  return { board: answered.state, secrets: answered.secrets };
}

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
      // Its gap is the task's answer, and the board reads back as the same template and variant (never offered again).
      expect(Object.values(made.secrets.gaps)[0].final).toBe(true);
      expect(detectTemplate(made.state)).toEqual({ template, key: made.ui.key });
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

  it("writes a coefficient of 1 or −1 as a mathematics book does: e^(−x), not e^(−1x)", async () => {
    const last: Rng = (n) => n - 1;
    const made = await buildPractice({ board: emptyBoard(), secrets: emptySecrets() }, { template: "produkt-exp", level: 3 }, "lignende", none, cas, last);
    if (!made.ok) throw new Error(made.message);
    expect(made.ui.task).toContain("e^{-x}");
    expect(made.ui.task).not.toMatch(/(?<![\d.])1\s?x/);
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

  it("is read from the task of the gap just answered, not from an earlier task still on the board", async () => {
    // A product rule worked through earlier stands on the board (with its roles); then e^(2x) = 5 is solved below it.
    const both = await board(
      {
        si: "Produktregelen.",
        gjør: [
          { type: "roller", sett: { u: "x^2", v: "e^x" } },
          { type: "utregning", id: "p", linjer: [{ uttrykk: "(u*v)'=u'*v+u*v'", rolle: "regel" }, "f(x)=x^2*e^x"] },
        ],
      },
      {
        si: "Likningen.",
        gjør: [
          { type: "utregning", id: "q", linjer: ["e^(2*x)=5", { uttrykk: "2*x=ln(5)", fordi: "ln på begge sider" }] },
          { type: "luke", id: "m", i: "q", uttrykk: "x=□", fasit: "ln(5)/2", svar: true },
        ],
      }
    );
    expect(detectTemplate(both.board, both.secrets.gaps.m.field)).toEqual({ template: "eksp-likning", key: "e^(2*x)=5" });
    // And so the offer after it: «Prøv en lignende» is another equation, not a derivative.
    const answered = await answerGap(both.board, both.secrets, "m", "ln(5)/2", gapKey(both.board, "m"), cas);
    if (!answered.ok) throw new Error(answered.message);
    const made = await practiceOffer({ board: answered.state, secrets: answered.secrets }, none, cas, { gap: "m" });
    expect(made?.offer.template).toBe("eksp-likning");
  });

  it("keys a tangent by the point's value, as the templates do (3+0 is 3)", async () => {
    const tangent = await board({
      si: "Tangenten.",
      gjør: [
        { type: "graf", id: "g", x: [0, 6] },
        { type: "funksjon", id: "f", uttrykk: "x^2-2*x+1" },
        { type: "tangent", id: "T", kurve: "f", x: "3+0" },
      ],
    });
    expect(detectTemplate(tangent.board)).toEqual({ template: "tangent", key: "x^2-2*x+1@3" });
  });

  it("is none when nothing fits (vectors): then nothing is offered", async () => {
    const vectors = await board({ si: "Summen.", gjør: [{ type: "graf", id: "g", x: [-1, 5] }, { type: "vektor", id: "u", fra: [0, 0], til: [2, 1] }] });
    expect(detectTemplate(vectors.board)).toBeNull();
    expect(await practiceOffer(vectors, { tasks: [], verdicts: ["ok", "ok"] }, cas)).toBeNull();
  });
});

describe("a finished task", () => {
  it("is finished only when the gap with the task's answer is answered, not a step on the way", async () => {
    // e^(2x) = 5: the student takes the step 2x = ln 5 in a gap, but x is still to be found.
    const step = await board({
      si: "Ta ln på begge sider.",
      gjør: [
        { type: "utregning", id: "r", linjer: ["e^(2*x)=5"] },
        { type: "luke", id: "l", i: "r", uttrykk: "2*x=□", fasit: "ln(5)" },
      ],
    });
    const middle = await answerGap(step.board, step.secrets, "l", "ln(5)", gapKey(step.board), cas);
    if (!middle.ok) throw new Error(middle.message);
    expect(middle.verdict).toBe("ok");
    expect(taskClosed(middle.secrets, "l")).toBe(false);
    // The tutor's next gap is the answer (svar): answered right, the task is done.
    const next = await executeStep(middle.state, middle.secrets, parseStepOk({ si: "Del på 2.", gjør: [{ type: "luke", id: "m", i: "r", uttrykk: "x=□", fasit: "ln(5)/2", svar: true }] }), cas, { earlier: [], n: 2 });
    if (!next.ok) throw new Error(next.message);
    const last = await answerGap(next.state, next.secrets, "m", "ln(5)/2", gapKey(next.state, "m"), cas);
    if (!last.ok) throw new Error(last.message);
    expect(taskClosed(last.secrets, "m")).toBe(true);
  });

  it("is not finished while a gap is open, even when the answer's gap is answered", async () => {
    const answered = await e1Answered();
    const more = await executeStep(answered.board, answered.secrets, parseStepOk({ si: "Og en til.", gjør: [{ type: "utregning", id: "s", linjer: ["g(x)=x^3"] }, { type: "luke", id: "n", i: "s", uttrykk: "g'(x)=□", fasit: "3*x^2" }] }), cas, { earlier: [], n: 2 });
    if (!more.ok) throw new Error(more.message);
    expect(taskClosed(answered.secrets, "l")).toBe(true);
    expect(taskClosed(more.secrets, "l")).toBe(false);
  });

  it("is not finished by a step on the way in the next task, while the last task's answer still stands answered", async () => {
    // E1 is done (its svar gap answered); the tutor goes on with a step on the way in a gap of its own.
    const answered = await e1Answered();
    const more = await executeStep(answered.board, answered.secrets, parseStepOk({ si: "Neste.", gjør: [{ type: "utregning", id: "s", linjer: ["e^(2*x)=5"] }, { type: "luke", id: "n", i: "s", uttrykk: "2*x=□", fasit: "ln(5)" }] }), cas, { earlier: [], n: 2 });
    if (!more.ok) throw new Error(more.message);
    const step = await answerGap(more.state, more.secrets, "n", "ln(5)", gapKey(more.state, "n"), cas);
    if (!step.ok) throw new Error(step.message);
    expect(step.verdict).toBe("ok");
    // Every gap is answered and a svar gap is among them, but the one just answered was a step on the way.
    expect(taskClosed(step.secrets, "n")).toBe(false);
  });
});

describe("a final answer typed in the chat", () => {
  /** x = □ as the task's answer, after the step 2x = ln 5. */
  const finalGap = () =>
    board({
      si: "Del på 2.",
      gjør: [
        { type: "utregning", id: "r", linjer: ["e^(2*x)=5", { uttrykk: "2*x=ln(5)", fordi: "ln på begge sider" }] },
        { type: "luke", id: "m", i: "r", uttrykk: "x=□", fasit: "ln(5)/2", svar: true },
      ],
    });

  it("goes to the task's open answer gap when it reads as maths: a bare expression or «x = …»", async () => {
    const { board: state, secrets } = await finalGap();
    const key = gapKey(state, "m");
    expect(chatGapAnswer(state, secrets, "ln(5)/2", key)).toEqual({ gap: "m", answer: "ln(5)/2", key });
    expect(chatGapAnswer(state, secrets, "x = ln(5)/2.", key)).toEqual({ gap: "m", answer: "ln(5)/2", key });
  });

  it("reads what the gap's own input reads: a decimal comma and x²", async () => {
    const half = await board({ si: "Del på 2.", gjør: [{ type: "utregning", id: "r", linjer: ["2*x=1"] }, { type: "luke", id: "m", i: "r", uttrykk: "x=□", fasit: "1/2", svar: true }] });
    const key = gapKey(half.board, "m");
    expect(chatGapAnswer(half.board, half.secrets, "0,5", key)).toEqual({ gap: "m", answer: "0.5", key });
    expect(chatGapAnswer(half.board, half.secrets, "x = 0,5", key)).toEqual({ gap: "m", answer: "0.5", key });
    const square = await board({ si: "Deriver.", gjør: [{ type: "utregning", id: "r", linjer: ["f(x)=x^3/3"] }, { type: "luke", id: "m", i: "r", uttrykk: "f'(x)=□", fasit: "x^2", svar: true }] });
    expect(chatGapAnswer(square.board, square.secrets, "x²", gapKey(square.board, "m"))?.answer).toBe("x^2");
  });

  it("is only for the gap the student's page showed: with another gap's key (the board moved on elsewhere), or none, it is an ordinary message", async () => {
    const { board: state, secrets } = await finalGap();
    expect(chatGapAnswer(state, secrets, "ln(5)/2", "0d6f7a1b-2c3d-4e5f-8a9b-0c1d2e3f4a5b")).toBeNull();
    expect(chatGapAnswer(state, secrets, "ln(5)/2", undefined)).toBeNull();
  });

  it("is an ordinary message otherwise: words, another left side, a gap for a step on the way, or a gap in part of a line", async () => {
    const { board: state, secrets } = await finalGap();
    const key = gapKey(state, "m");
    expect(chatGapAnswer(state, secrets, "Jeg tror det blir ln 5 delt på 2", key)).toBeNull();
    expect(chatGapAnswer(state, secrets, "y = ln(5)/2", key)).toBeNull();
    expect(chatGapAnswer(state, secrets, "vet ikke", key)).toBeNull();
    const step = await board({ si: "Ta ln.", gjør: [{ type: "utregning", id: "r", linjer: ["e^(2*x)=5"] }, { type: "luke", id: "l", i: "r", uttrykk: "2*x=□", fasit: "ln(5)" }] });
    expect(chatGapAnswer(step.board, step.secrets, "ln(5)", gapKey(step.board))).toBeNull();
    // E1's gap is one term of the line: a whole derivative typed in the chat isn't that term.
    const e = await e1();
    expect(chatGapAnswer(e.board, e.secrets, "x^2*e^x", gapKey(e.board))).toBeNull();
  });
});

describe("the offer after a finished task", () => {
  it("offers a task like it, and a harder one only after two right answers in a row, bound to the board's version", async () => {
    const answered = await e1Answered();
    expect((await practiceOffer(answered, { tasks: [], verdicts: ["feil", "ok"] }, cas))?.offer).toMatchObject({
      kind: "ovelse",
      template: "produkt-exp",
      level: 1,
      options: ["lignende"],
      version: answered.board.version,
    });
    expect((await practiceOffer(answered, { tasks: [], verdicts: ["ok", "ok"] }, cas))?.offer.options).toEqual(["lignende", "vanskeligere"]);
  });

  it("leaves out a choice with no variant left, and offers nothing when none is left", async () => {
    const answered = await e1Answered();
    // A draw that always picks the first option: at level 1 that is x²·eˣ, the task just finished; at level 2 a new one.
    const first: Rng = () => 0;
    expect((await practiceOffer(answered, { tasks: [], verdicts: ["ok", "ok"] }, cas, { rng: first }))?.offer.options).toEqual(["vanskeligere"]);
    expect(await practiceOffer(answered, { tasks: [], verdicts: ["ok"] }, cas, { rng: first })).toBeNull();
  });

  it("comes with the variant code made and checked for each choice, which stays on the server", async () => {
    const answered = await e1Answered();
    const made = await practiceOffer(answered, { tasks: [], verdicts: ["ok", "ok"] }, cas);
    if (!made) throw new Error("no offer");
    expect(Object.keys(made.variants).sort()).toEqual(["lignende", "vanskeligere"]);
    expect(made.variants.lignende).toMatchObject({ ui: { kind: "oving", level: 1 }, step: { overskrift: "Ny oppgave" } });
    expect(made.variants.vanskeligere?.ui.level).toBe(2);
    // The offer the page gets names the choices only: nothing of the variants, their tasks or their fasit.
    expect(Object.keys(made.offer).sort()).toEqual(["id", "kind", "level", "options", "template", "version"]);
  });

  it("is made within what is left of the answer's CAS budget, and stops with the answer", async () => {
    const spent = casBudget(3);
    spent.take(3);
    expect(await offerCas(spent, new AbortController().signal)(giac`1+1`)).toEqual({ ok: false, message: OVER_BUDGET });
    const left = casBudget(3);
    expect((await offerCas(left, new AbortController().signal)(giac`1+1`)).ok).toBe(true);
    expect(left.used()).toBe(1);
    const stop = new AbortController();
    stop.abort();
    expect((await offerCas(casBudget(3), stop.signal)(giac`1+1`)).ok).toBe(false);
  });

  it("is not made once the answer is stopped", async () => {
    const answered = await e1Answered();
    const stop = new AbortController();
    stop.abort();
    expect(await practiceOffer(answered, none, cas, { signal: stop.signal })).toBeNull();
  });

  it("knows a practice task code gave by its text, with its level, and closes it like any task", async () => {
    const made = await buildPractice(await e1(), { template: "kjerne-ln", level: 2 }, "lignende", none, cas);
    if (!made.ok) throw new Error(made.message);
    expect(taskClosed(made.secrets, "l")).toBe(false);
    const answered = await answerGap(made.state, made.secrets, "l", made.secrets.gaps.l.fasit!, gapKey(made.state), cas);
    if (!answered.ok) throw new Error(answered.message);
    expect(answered.verdict).toBe("ok");
    expect(taskClosed(answered.secrets, "l")).toBe(true);
    const offer = await practiceOffer({ board: answered.state, secrets: answered.secrets }, { tasks: [made.ui], verdicts: ["ok", "ok"] }, cas);
    expect(offer?.offer).toMatchObject({ template: "kjerne-ln", level: 2, options: ["lignende", "vanskeligere"] });
  });

  it("is taken only by its own id, with a choice it offers, on the board it was made for", () => {
    const offer = { kind: "ovelse" as const, id: "6f1d1b5e-9a77-4d8f-9a55-0a5e8a2b2c10", template: "kvotient", level: 1, options: ["lignende" as const], version: 7 };
    expect(offerFor([offer], offer.id, "lignende", 7)).toEqual(offer);
    expect(offerFor([offer], offer.id, "vanskeligere", 7)).toBeNull();
    expect(offerFor([offer], "9b2e8d3c-1f4a-4b6e-8c7d-2a1b3c4d5e6f", "lignende", 7)).toBeNull();
    expect(offerFor([{ ...offer, template: "ukjent" }], offer.id, "lignende", 7)).toBeNull();
    // The board has moved on since (a new gap in the tutor's answer, another device): the offer no longer holds.
    expect(offerFor([offer], offer.id, "lignende", 8)).toBeNull();
  });
});
