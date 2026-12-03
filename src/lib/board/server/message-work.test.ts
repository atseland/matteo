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
    expect(workInMessage("Jeg løste x² − 5x + 6 = 0 og fikk x = 2 og x = 3.")).toEqual(["x^2 - 5x + 6 = 0", "x = 2", "x = 3"]);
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

  it("puts the lines on the board, checked, with code's ring on the first that doesn't hold, and tells the tutor", async () => {
    const work = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg deriverte f(x) = x^2 · e^x og fikk f'(x) = 2x · e^x. Er det riktig?", giacCas());
    expect(work).not.toBeNull();
    expect(boardStepSchema.safeParse(work!.step).success).toBe(true);
    expect(work!.step).toMatchObject({ version: 1, n: 1, si: "", colours: [] });
    expect(work!.step.ops).toContainEqual({ op: "merke", mark: { kind: "ring", id: "kode-e", target: "e.2", byCode: true } });
    const e = work!.state.fields.find((f) => f.id === "e");
    expect(e?.kind === "elevarbeid" && e.lines.map((l) => l.check)).toEqual([null, "feil"]);
    expect(describeBoard(work!.state, work!.secrets)).toContain("e: elevarbeid (venstre, fra teksten)");
    expect(work!.note).toMatch(/står alt på tavla som e/);
  }, 60_000);

  it("uses a field id the board doesn't have yet, and does nothing without work", async () => {
    const first = await messageWorkStep(emptyBoard(), emptySecrets(), "Jeg fikk f(x) = x^2 og f'(x) = 2x.", giacCas());
    const second = await messageWorkStep(first!.state, first!.secrets, "Så fikk jeg g(x) = x^3 og g'(x) = 3x^2.", giacCas());
    expect(second!.step.version).toBe(2);
    expect(second!.state.fields.map((f) => f.id)).toEqual(["e", "e2"]);
    expect(await messageWorkStep(emptyBoard(), emptySecrets(), "Hva er en derivert?", giacCas())).toBeNull();
  }, 60_000);
});
