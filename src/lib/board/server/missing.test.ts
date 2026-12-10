import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { definitions, missingPart } from "../check";
import { boardViewSchema } from "../content";
import { parseStep } from "../lang";
import { applyOps, EMPTY_VIEW } from "../stream";
import { answerGap } from "./answer";
import { describeBoard } from "./describe";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { messageWorkStep } from "./message-work";
import { boardView, emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

/** «Her mangler noe»: the tutor marks a line, code works out with the CAS what is missing and draws the box. */
describe.skipIf(!existsSync(giacPath()))("the «mangler» box (real Giac)", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();

  async function step(state: BoardState, secrets: BoardSecrets, gjør: unknown[]) {
    const parsed = parseStep({ si: "Se her.", gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return executeStep(state, secrets, parsed.step, cas, { earlier: [], n: 1 });
  }
  const lineOf = (state: BoardState, id: string) => {
    for (const f of boardView(state).fields) if (f.kind === "utregning" || f.kind === "elevarbeid") for (const l of f.lines) if (l.id === id) return l;
    return null;
  };

  it("finds a missing factor (the chain rule's inner derivative) and boxes it after the product", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (!out.ok) return;
    const l = lineOf(out.state, "e.2")!;
    expect(l.missing).toEqual({ kind: "faktor", label: "mangler en faktor", path: "e.2.h.f2" });
    // The box is a term of its own, as a gap's is: the board can address it (and later make it a gap).
    expect(l.terms.find((t) => t.path === "e.2.h.f2")).toMatchObject({ gap: true, slot: "luke" });
    // The box reads as a factor of its own: a multiplication dot before it (review 9).
    expect(l.align.rest).toMatch(/\\cdot \\htmlData\{t=e\.2\.h\.f2,r=luke\}/);
    // The line as the student wrote it is still what is checked and corrected.
    expect(l.source).toBe("f'(x)=e^(3*x^2)");
    expect(boardViewSchema.safeParse(boardView(out.state)).success).toBe(true);
    expect(applyOps(EMPTY_VIEW, out.part.ops)).toEqual(boardView(out.state));
    expect(describeBoard(out.state, out.secrets)).toMatch(/e\.2: .*mangler en faktor \(boksen e\.2\.h\.f2\)/);
  }, 30_000);

  it("finds a missing term (the product rule's second term) and draws + box", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"] };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (!out.ok) return;
    expect(lineOf(out.state, "e.2")!.missing).toEqual({ kind: "ledd", label: "mangler et ledd", path: "e.2.h.t2" });
  }, 30_000);

  it("keeps a mark on the line's terms on the same term when the box makes the side a product", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "understrek", mål: "e.2[3*x^2]" }, { type: "mangler", mål: "e.2" }]);
    if (!out.ok) throw new Error(out.message);
    const mark = out.state.marks.find((m) => m.kind === "understrek")!;
    expect("target" in mark && mark.target).toBe("e.2.h.f1.e");
    expect(lineOf(out.state, "e.2")!.terms.some((t) => t.path === "e.2.h.f1.e")).toBe(true);
  }, 30_000);

  it("refuses when nothing is missing, when the difference is no single factor or term, and on an equation", async () => {
    const right = await step(emptyBoard(), emptySecrets(), [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2", "f'(x)=2*x"] }, { type: "mangler", mål: "e.2" }]);
    expect(right).toMatchObject({ ok: false });
    if (!right.ok) expect(right.message).toMatch(/holder/);
    const other = await step(emptyBoard(), emptySecrets(), [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2", "f'(x)=x^2+1"] }, { type: "mangler", mål: "e.2" }]);
    expect(other).toMatchObject({ ok: false });
    if (!other.ok) expect(other.message).toMatch(/ring|lapp/);
    const equation = await step(emptyBoard(), emptySecrets(), [{ type: "elevarbeid", id: "e", linjer: ["x^2=9", "x=3"] }, { type: "mangler", mål: "e.2" }]);
    expect(equation).toMatchObject({ ok: false });
    const first = await step(emptyBoard(), emptySecrets(), [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2", "f'(x)=2*x"] }, { type: "mangler", mål: "e.1" }]);
    expect(first).toMatchObject({ ok: false });
  }, 30_000);

  it("works on the lines code put on the board from the student's message (E2)", async () => {
    const work = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg skal derivere f(x) = e^(3x^2). Jeg fikk f'(x) = e^(3x^2), siden e^x er sin egen deriverte. Stemmer det?", cas);
    expect(work).not.toBeNull();
    const out = await step(work!.state, work!.secrets, [{ type: "mangler", mål: "e.2" }]);
    expect(out.ok, out.ok ? "" : out.message).toBe(true);
    if (out.ok) expect(lineOf(out.state, "e.2")!.missing?.kind).toBe("faktor");
  }, 30_000);
  it("refuses a box whose filled-in line would still be wrong somewhere: not defined where the right answer is (review 6)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=x^3", "f'(x)=3*x/(x-1)"] };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }]);
    expect(out).toMatchObject({ ok: false });
    if (!out.ok) expect(out.message).toMatch(/x = 1/);
  }, 30_000);

  it("fills the box with what was missing once the gap in its field is answered right, and not before (smoke 2)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const gap = { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=□", fasit: "6*x*e^(3*x^2)", svar: true };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }, gap]);
    if (!out.ok) throw new Error(out.message);
    // The value is code's, kept from the tutor's view and the board until then.
    expect(lineOf(out.state, "e.2")!.align.rest).not.toMatch(/6/);
    expect(describeBoard(out.state, out.secrets)).not.toMatch(/6\*x/);
    const key = out.secrets.gaps.l.key!;
    const wrong = await answerGap(out.state, out.secrets, "l", "e^(3*x^2)", key, cas);
    if (!wrong.ok) throw new Error(wrong.message);
    expect(lineOf(wrong.state, "e.2")!.missing).not.toHaveProperty("filled");
    const right = await answerGap(out.state, out.secrets, "l", "6*x*e^(3*x^2)", key, cas);
    if (!right.ok) throw new Error(right.message);
    expect(right.verdict).toBe("ok");
    const l = lineOf(right.state, "e.2")!;
    expect(l.missing).toMatchObject({ kind: "faktor", filled: true, label: "faktoren som manglet" });
    // The box holds the factor, as a term the board still addresses.
    expect(l.align.rest).toMatch(/\\htmlData\{t=e\.2\.h\.f2,r=luke\}\{\{6 ?x\}\}/);
    expect(boardViewSchema.safeParse(boardView(right.state)).success).toBe(true);
    // The step that answers the gap fills the box too, so the client's board is the stored one.
    let view = boardView(out.state);
    view = applyOps(view, right.step.ops);
    expect(view).toEqual(boardView(right.state));
  }, 60_000);

  it("fills the box when a gap in another field is answered right with the box's line filled in, and only then (smoke 3)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const calc = { type: "utregning", id: "r", linjer: ["f(x)=e^(3*x^2)"] };
    for (const [uttrykk, fasit, answer, fills] of [
      ["f'(x)=□", "6*x*e^(3*x^2)", "6*x*e^(3*x^2)", true],
      ["f'(x)=e^(3*x^2)*□", "6*x", "6*x", true],
      ["(3*x^2)'=□", "6*x", "6*x", false],
    ] as const) {
      const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }, calc, { type: "luke", id: "l", i: "r", uttrykk, fasit }]);
      if (!out.ok) throw new Error(out.message);
      const right = await answerGap(out.state, out.secrets, "l", answer, out.secrets.gaps.l.key!, cas);
      if (!right.ok) throw new Error(right.message);
      expect(right.verdict).toBe("ok");
      const l = lineOf(right.state, "e.2")!;
      if (fills) expect(l.missing, uttrykk).toMatchObject({ filled: true, label: "faktoren som manglet" });
      else expect(l.missing, uttrykk).not.toHaveProperty("filled");
      expect(applyOps(boardView(out.state), right.step.ops)).toEqual(boardView(right.state));
    }
  }, 90_000);

  it("takes the hint by the box's line away when an answer in another field fills the box (review 7, F7)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const calc = { type: "utregning", id: "r", linjer: ["f(x)=e^(3*x^2)"] };
    const hints = [
      { type: "lapp", mål: "e.2", tekst: "bruk kjerneregelen" },
      { type: "notat", id: "m", tekst: "kjerneregelen", ved: "e.2" },
      { type: "lapp", mål: "e.1", tekst: "dette er gitt" },
    ];
    const gap = { type: "luke", id: "l", i: "r", uttrykk: "f'(x)=□", fasit: "6*x*e^(3*x^2)" };
    const out = await step(emptyBoard(), emptySecrets(), [work, { type: "mangler", mål: "e.2" }, calc, ...hints, gap]);
    if (!out.ok) throw new Error(out.message);
    const right = await answerGap(out.state, out.secrets, "l", "6*x*e^(3*x^2)", out.secrets.gaps.l.key!, cas);
    if (!right.ok) throw new Error(right.message);
    expect(lineOf(right.state, "e.2")!.missing).toMatchObject({ filled: true });
    // The box's line is solved: its hints go; the one by the given line stays.
    expect(right.state.marks.flatMap((m) => (m.kind === "lapp" ? [m.target] : []))).toEqual(["e.1"]);
    expect(right.state.fields.some((f) => f.id === "m")).toBe(false);
    expect(applyOps(boardView(out.state), right.step.ops)).toEqual(boardView(right.state));
  }, 60_000);

  it("works out what is missing from the defined function, not from a wrong line before it (review 5)", async () => {
    // f′(x) = 3x is wrong already: the box in f′(x) = x is the factor 2 (from f), never 3 (from the line before).
    const lines = ["f(x)=x^2", "f'(x)=3*x"];
    const found = await missingPart(lines.at(-1)!, "f'(x)=x", cas, { defs: definitions(lines) });
    expect(found).toEqual({ ok: true, kind: "faktor", value: "2" });
    // Without a definition the line before with the same left side is all there is to go on.
    const bare = await missingPart("f'(x)=2*x", "f'(x)=x", cas);
    expect(bare).toEqual({ ok: true, kind: "faktor", value: "2" });
  }, 30_000);

  it("draws the same box once when mangler is applied again, and keeps the marks where they are (review 8)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const once = await step(emptyBoard(), emptySecrets(), [work, { type: "understrek", mål: "e.2[3*x^2]" }, { type: "mangler", mål: "e.2" }]);
    if (!once.ok) throw new Error(once.message);
    const twice = await step(once.state, once.secrets, [{ type: "mangler", mål: "e.2" }]);
    expect(twice.ok, twice.ok ? "" : twice.message).toBe(true);
    if (!twice.ok) return;
    const mark = twice.state.marks.find((m) => m.kind === "understrek")!;
    expect("target" in mark && mark.target).toBe("e.2.h.f1.e");
    expect(lineOf(twice.state, "e.2")!.missing?.path).toBe("e.2.h.f2");
    expect(lineOf(twice.state, "e.2")!.terms.some((t) => t.path === "e.2.h.f1.e")).toBe(true);
  }, 30_000);
});
