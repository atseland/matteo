import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { boardStepSchema } from "../stream";
import { describeBoard } from "./describe";
import { giacCas } from "./giac";
import { messageWorkStep, workInMessage } from "./message-work";
import { emptyBoard, emptySecrets } from "./state";

describe("the student's own lines in a message", () => {
  it("finds the lines of work the student says they did, in order", () => {
    expect(workInMessage("Jeg deriverte f(x) = x^2 · e^x og fikk f'(x) = 2x · e^x. Er det riktig?")).toEqual(["f(x) = x^2 * e^x", "f'(x) = 2x * e^x"]);
    expect(workInMessage("Jeg skal derivere f(x) = e^(3x^2). Jeg fikk f'(x) = e^(3x^2), siden e^x er sin egen deriverte. Stemmer det?")).toEqual([
      "f(x) = e^(3x^2)",
      "f'(x) = e^(3x^2)",
    ]);
    // Roots stay one solution set, as the student means them.
    expect(workInMessage("Jeg løste x² − 5x + 6 = 0 og fikk x = 2 og x = 3.")).toEqual(["x^2 - 5x + 6 = 0", "x = 2 or x = 3"]);
    expect(workInMessage("Jeg fikk x = 2 eller x = 3 da jeg løste x^2-5x+6=0.")).toEqual(["x = 2 or x = 3", "x^2-5x+6=0"]);
    expect(workInMessage("Jeg deriverte f(x) = x^3 og fikk f'(x) = 3x^2, så f'(2) = 12.")).toEqual(["f(x) = x^3", "f'(x) = 3x^2", "f'(2) = 12"]);
  });

  it("keeps the student's lines apart: a line break ends a line, and two equations never merge into one", () => {
    expect(workInMessage("Jeg regnet: x^2=9\nx=3. Så fikk jeg y=4.")).toEqual(["x^2=9", "x=3", "y=4"]);
    expect(workInMessage("Jeg fikk x^2=9 x=3")).toEqual(["x^2=9", "x=3"]);
    expect(workInMessage("Jeg fikk x = 2 y = 3")).toEqual(["x = 2", "y = 3"]);
  });

  it("reads nothing when the student doesn't say it is their work, or there is only one equation", () => {
    expect(workInMessage("Hvordan løser jeg e^(2x) = 5? Jeg vet ikke hvor jeg skal begynne.")).toBeNull();
    expect(workInMessage("Hvordan finner jeg topp- og bunnpunktene til f(x) = x^3 - 3x?")).toBeNull();
    expect(workInMessage("Jeg fikk f'(x) = 2x. Stemmer det?")).toBeNull();
    expect(workInMessage("Takk, nå skjønte jeg det!")).toBeNull();
  });

  it("never takes a Norwegian word into the maths", () => {
    // «i» is a word here, not a factor: the line stops before it.
    expect(workInMessage("Jeg fikk f(x) = 2x i det første punktet og g(x) = x^2 i det andre.")).toEqual(["f(x) = 2x", "g(x) = x^2"]);
  });
});

describe.skipIf(!existsSync(giacPath()))("the code step for the student's lines (real Giac)", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("puts the lines on the board, with ✓ only where the CAS proves a line, never a wrong verdict, and tells the tutor", async () => {
    const work = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg deriverte f(x) = x^2 · e^x og fikk f'(x) = 2x · e^x. Er det riktig?", giacCas());
    expect(work).not.toBeNull();
    expect(boardStepSchema.safeParse(work!.step).success).toBe(true);
    expect(work!.step).toMatchObject({ version: 1, n: 1, si: "", colours: [] });
    // The line doesn't follow, but code doesn't say so: pointing out the error is the tutor's, with its own checked steps.
    expect(JSON.stringify(work!.step.ops)).not.toContain("ring");
    const e = work!.state.fields.find((f) => f.id === "e");
    expect(e?.kind === "elevarbeid" && e.lines.map((l) => l.check)).toEqual([null, "uavklart"]);
    expect(describeBoard(work!.state, work!.secrets)).toContain("e: elevarbeid (venstre, fra teksten)");
    expect(work!.note).toMatch(/står alt på tavla som e/);
  }, 60_000);

  /** The checks code puts on the lines of a message, and the line it rings (0 for none). */
  async function verdicts(text: string) {
    const work = await messageWorkStep(emptyBoard(), emptySecrets(), text, giacCas());
    const e = work!.state.fields.find((f) => f.id === "e");
    const ring = work!.state.marks.find((m) => m.id === "kode-e");
    return { checks: e?.kind === "elevarbeid" ? e.lines.map((l) => l.check) : null, ring: ring && "target" in ring ? ring.target : null };
  }

  it("never marks a right line wrong: roots, an incomplete set of roots and a new equation get no wrong verdict", async () => {
    // Both roots, said with «og» or «eller»: one solution set, which holds.
    expect(await verdicts("Jeg løste x² − 5x + 6 = 0 og fikk x = 2 og x = 3.")).toEqual({ checks: [null, "ok"], ring: null });
    expect(await verdicts("Jeg løste x^2-5x+6=0 og fikk x = 2 eller x = 3")).toEqual({ checks: [null, "ok"], ring: null });
    // One root of two is a root: not wrong, only not settled.
    expect(await verdicts("Jeg løste x^2-5x+6=0 og fikk x = 2")).toEqual({ checks: [null, "uavklart"], ring: null });
    // Two tasks in one message: the second equation is no step from the first one's answer.
    expect(await verdicts("Jeg løste x+1=3 og fikk x=2, og 2x=8 ga x=4.")).toEqual({ checks: [null, "ok", "uavklart", "ok"], ring: null });
    // A derivative and a value.
    expect(await verdicts("Jeg deriverte f(x) = x^3 og fikk f'(x) = 3x^2, så f'(2) = 12.")).toEqual({ checks: [null, "ok", "ok"], ring: null });
  }, 60_000);

  it("never marks a line wrong, also where it plainly doesn't hold, and never rings one", async () => {
    // Two tasks the student did one after the other: the second root is no root of the first equation.
    expect(await verdicts("Jeg løste x²=4 og fikk x=2. Deretter fikk jeg x=3 fra x²=9")).toMatchObject({ ring: null });
    expect((await verdicts("Jeg løste x²=4 og fikk x=2. Deretter fikk jeg x=3 fra x²=9")).checks).not.toContain("feil");
    expect(await verdicts("Jeg løste x^2-5x+6=0 og fikk x = 4")).toEqual({ checks: [null, "uavklart"], ring: null });
    expect(await verdicts("Jeg deriverte f(x) = x^3 og fikk f'(x) = 3x^2, så f'(2) = 6.")).toEqual({ checks: [null, "ok", "uavklart"], ring: null });
    expect(await verdicts("Jeg deriverte f(x) = x^2 · e^x og fikk f'(x) = 2x · e^x.")).toEqual({ checks: [null, "uavklart"], ring: null });
  }, 60_000);

  it("tells the tutor the truth: a derivation the CAS refutes reads «holder ikke», a doubtful reading stays undecided", async () => {
    const told = async (text: string) => {
      const work = await messageWorkStep(emptyBoard(), emptySecrets(), text, giacCas());
      return { board: describeBoard(work!.state, work!.secrets), note: work!.note, view: work!.step };
    };
    // E2: one equation per line, the second a derivative of the first. The student still sees no verdict.
    const e2 = await told("Jeg skal derivere f(x) = e^(3x^2). Jeg fikk f'(x) = e^(3x^2), siden e^x er sin egen deriverte. Stemmer det?");
    expect(e2.board).toMatch(/e\.2: f'\(x\) = e\^\(3x\^2\) — holder ikke \(CAS\)/);
    expect(e2.board).not.toMatch(/e\.2:.*kunne ikke avgjøre/);
    expect(JSON.stringify(e2.view)).not.toContain("feil");
    expect(e2.note).toMatch(/holder ikke/);
    // A value at a point is a derivation too.
    expect((await told("Jeg deriverte f(x) = x^3 og fikk f'(x) = 3x^2, så f'(2) = 6.")).board).toMatch(/e\.3: f'\(2\) = 6 — holder ikke \(CAS\)/);
    // Roots, and several equations in one sentence, are a guess at what the student meant: undecided.
    expect((await told("Jeg løste x^2-5x+6=0 og fikk x = 2 og x = 4")).board).toMatch(/e\.2: .*\(CAS kunne ikke avgjøre\)/);
    expect((await told("Jeg fikk x^2=9 x=4")).board).toMatch(/e\.2: .*\(CAS kunne ikke avgjøre\)/);
  }, 60_000);

  it("scopes a function's definition to its own exercise, and tells the tutor no verdict when the grouping is a guess (review 3)", async () => {
    const work = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg fikk f(x) = x^2, f'(x) = 2x og f(x) = x^3, f'(x) = 3x^2.", giacCas());
    expect(work).not.toBeNull();
    // Each exercise in its own field: the second derivative is checked against its own f.
    const checks = Object.fromEntries(work!.state.fields.map((f) => [f.id, f.kind === "elevarbeid" ? f.lines.map((l) => l.check) : null]));
    expect(checks).toEqual({ e: [null, "ok"], e2: [null, "ok"] });
    const board = describeBoard(work!.state, work!.secrets);
    expect(board).not.toMatch(/holder ikke/);
    expect(work!.note).toMatch(/som e og e2/);
    expect(boardStepSchema.safeParse(work!.step).success).toBe(true);
    // A wrong line in an exercise read from a guess at the grouping is not called wrong to the tutor either.
    const wrong = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg fikk f(x) = x^2, f'(x) = 2x og f(x) = x^3, f'(x) = 3x.", giacCas());
    expect(describeBoard(wrong!.state, wrong!.secrets)).not.toMatch(/holder ikke/);
  }, 60_000);

  it("keeps labelled exercises apart: «Oppgave n», «a)», a blank line, and checks none against another's f (review 5)", async () => {
    const fields = async (text: string) => {
      const work = await messageWorkStep(emptyBoard(), emptySecrets(), text, giacCas());
      expect(work, text).not.toBeNull();
      const lines = Object.fromEntries(work!.state.fields.map((f) => [f.id, f.kind === "elevarbeid" ? f.lines.map((l) => l.source) : null]));
      return { lines, board: describeBoard(work!.state, work!.secrets) };
    };
    // f′(2) = 12 is exercise 2's own: with exercise 1's f(x) = x² it would be refuted.
    const labelled = await fields("Oppgave 1: Jeg fikk f(x) = x^2 og f'(x) = 2x.\nOppgave 2: Jeg fikk f'(2) = 12.");
    expect(labelled.lines).toEqual({ e: ["f(x) = x^2", "f'(x) = 2x"], e2: ["f'(2) = 12"] });
    expect(labelled.board).not.toMatch(/holder ikke/);
    const parts = await fields("Jeg fikk a) f(x) = x^2, f'(x) = 2x b) f'(2) = 12");
    expect(parts.lines).toEqual({ e: ["f(x) = x^2", "f'(x) = 2x"], e2: ["f'(2) = 12"] });
    expect(parts.board).not.toMatch(/holder ikke/);
    const blank = await fields("Jeg fikk f(x) = x^2 og f'(x) = 2x.\n\nf'(2) = 12");
    expect(blank.lines).toEqual({ e: ["f(x) = x^2", "f'(x) = 2x"], e2: ["f'(2) = 12"] });
    expect(blank.board).not.toMatch(/holder ikke/);
  }, 60_000);

  it("uses a field id the board doesn't have yet, and does nothing without work", async () => {
    const first = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg fikk f(x) = x^2 og f'(x) = 2x.", giacCas());
    const second = await messageWorkStep(first!.state, first!.secrets, "Så fikk jeg g(x) = x^3 og g'(x) = 3x^2.", giacCas());
    expect(second!.step.version).toBe(2);
    expect(second!.state.fields.map((f) => f.id)).toEqual(["e", "e2"]);
    expect(await messageWorkStep(emptyBoard(), emptySecrets(), "Hva er en derivert?", giacCas())).toBeNull();
  }, 60_000);
});
