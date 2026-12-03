import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  boardMathInChat,
  casSyntaxInChat,
  chatStats,
  decideChecks,
  parseCases,
  reportRows,
  transcript,
  type RunRecord,
  type TavleCase,
} from "./tavle-eval";

const yaml = (body: string) => `cases:\n${body}`;
const one = `  - id: e1
    eksempel: E1
    student: "Jeg fikk 2x e^x"
    forventer:
      felt: [elevarbeid]
      handlinger: [luke, roller]
      luke_fasit: "x^2*e^x"
      ring_elevlinje: 2
    good: Elevarbeid og luke.
`;

describe("the board eval's cases", () => {
  it("reads the repository's cases: E1–E8 and a control without the board", () => {
    const cases = parseCases(readFileSync(path.join(import.meta.dirname, "../../evals/tutor-tavle.yaml"), "utf8"));
    expect(cases.map((c) => c.eksempel)).toEqual(["E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "kontroll"]);
    expect(cases.find((c) => c.id === "e0-takk")).toMatchObject({ faglig: false, forventer: { tavle: false } });
    expect(cases.find((c) => c.id === "e3-grenseverdi")?.forventer.felt).toEqual(["graf", "tabell"]);
  });

  it("fills in the defaults: a maths case that expects the board, with no history", () => {
    const [c] = parseCases(yaml(`  - id: x\n    eksempel: E5\n    student: "Hei"\n    good: Kort.\n`));
    expect(c).toMatchObject({ faglig: true, history: [], forventer: { tavle: true } });
  });

  it("refuses an unknown field, action or key, a duplicate id, and says which case", () => {
    expect(() => parseCases(yaml(one.replace("[elevarbeid]", "[tavle]")))).toThrow(/case e1: forventer.felt.0: ukjent felt «tavle»/);
    expect(() => parseCases(yaml(one.replace("[luke, roller]", "[luke, pek]")))).toThrow(/ukjent handling «pek»/);
    expect(() => parseCases(yaml(one.replace("ring_elevlinje: 2", "ring_elevlinje: 2\n      ring: 1")))).toThrow(/case e1/);
    expect(() => parseCases(yaml(one + one))).toThrow(/e1 appears twice/);
    expect(() => parseCases("cases: []")).toThrow();
  });
});

describe("the chat measures", () => {
  it("counts maths that belongs on the board, not short terms", () => {
    expect(boardMathInChat("Svaret ditt er det første leddet, $u'v$.")).toEqual([]);
    expect(boardMathInChat("Hva blir $2x$?")).toEqual([]);
    expect(boardMathInChat("Da får du $f'(x) = 2x e^x + x^2 e^x$.")).toHaveLength(1);
    expect(boardMathInChat("Regelen er $$ (uv)' = u'v + uv' $$ her.")).toHaveLength(1);
    expect(boardMathInChat("Se på $\\dfrac{x^2-4}{x-2}$ nær 2.")).toHaveLength(1);
  });

  it("finds CAS syntax outside maths", () => {
    expect(casSyntaxInChat("Du fikk 2*x*e^x.")).toBe(true);
    expect(casSyntaxInChat("Du fikk $2x e^x$.")).toBe(false);
    expect(casSyntaxInChat("Bruk sqrt(x) her.")).toBe(true);
  });

  it("counts words per sentence (a formula is one word), long sentences and «Din tur» headings", () => {
    const stats = chatStats([
      "Du har derivert riktig, men ett ledd mangler.",
      "Produktregelen har to ledd, ett for hver faktor som deriveres, og nå ser vi på begge leddene her sammen igjen nå.",
      "**Din tur:** Hva blir $uv'$?",
    ]);
    expect(stats).toMatchObject({ sentences: 3, maxWords: 21, long: 1, headings: 1, boardMath: 0 });
  });
});

const record = (over: Partial<RunRecord> = {}): RunRecord => ({
  case: "e1",
  config: "m:low",
  chat: ["Ett ledd mangler.", "Her er arbeidet ditt."],
  steps: [
    { si: "Her er arbeidet ditt.", gjør: [{ type: "elevarbeid" }, { type: "roller" }], accepted: true },
    { si: "Fyll inn.", gjør: [{ type: "luke" }], accepted: false },
  ],
  raw: [],
  refused: ["handling"],
  reasons: ["Steget: …"],
  corrections: 1,
  toolCalls: [],
  teacherLines: { total: 2, ok: 1 },
  fields: ["elevarbeid"],
  gapFasits: ["x^2*e^x"],
  codeRings: [2],
  board: "[Tavla nå] …",
  ms: { retrieval: 400, firstText: 2000, firstStep: 4000, done: 6000 },
  usage: { input: 5000, output: 300, cacheRead: 0, reasoning: 0, turns: 2 },
  prompt: { systemChars: 9000, toolsChars: 2500, tools: 5 },
  checks: {},
  ...over,
});

describe("what code decides about an answer", () => {
  const [c] = parseCases(yaml(one)) as [TavleCase];

  it("checks the fields, the actions of accepted steps, the gap's fasit (with the CAS) and code's ring", async () => {
    const equal = async (a: string, b: string) => a.replace(/\s/g, "") === b.replace(/\s/g, "");
    expect(await decideChecks(c, record(), equal)).toEqual({ tavle: true, felt: true, handlinger: true, luke_fasit: true, ring_elevlinje: true });
    // A refused step's actions don't count; another line ringed doesn't either.
    const r = record({ steps: [{ si: "x", gjør: [{ type: "luke" }], accepted: false }], codeRings: [1], gapFasits: ["2*x"] });
    expect(await decideChecks(c, r, equal)).toEqual({ tavle: false, felt: true, handlinger: false, luke_fasit: false, ring_elevlinje: false });
  });

  it("passes a chat-only case only without board steps", async () => {
    const [chatOnly] = parseCases(yaml(`  - id: t\n    eksempel: kontroll\n    faglig: false\n    student: "Takk"\n    forventer: { tavle: false }\n    good: Kort.\n`));
    const none = record({ steps: [] });
    expect(await decideChecks(chatOnly, none, async () => false)).toEqual({ tavle: true });
    expect(await decideChecks(chatOnly, record(), async () => false)).toEqual({ tavle: false });
  });
});

describe("the report", () => {
  it("has one row per configuration with validity, time, board use, ✓ and the judge", () => {
    const [c] = parseCases(yaml(one));
    const runs = [record({ checks: { tavle: true, felt: true, luke_fasit: false } }), record({ config: "b", refused: [], corrections: 0 })];
    const { header, rows } = reportRows([c], runs, [
      { case: "e1", config: "m:low", korrekthet: 2, lar_eleven_jobbe: 2, tavla_bærer: 1, chatten_i_takt: 2, pedagogikk: 1, kritisk_feil: false, begrunnelse: "" },
    ]);
    const row = Object.fromEntries(header.map((h, i) => [h, rows[0].cells[i]]));
    expect(row).toMatchObject({
      config: "m:low",
      "gyldig 1. forsøk": "0 %",
      "første tavlesteg (median / p90)": "4.0 / 4.0 s",
      "tavlesteg/svar": "1.0",
      "forventet felt": "100 %",
      kodesjekker: "0 %",
      "lærersteg ✓": "50 % (1/2)",
      "dommer /10": "8.00",
    });
    expect(rows[1].cells[header.indexOf("gyldig 1. forsøk")]).toBe("100 %");
    expect(rows[1].cells[header.indexOf("dommer /10")]).toBe("–");
  });

  it("writes a transcript with the chat, the accepted steps and the board, and no refused step as shown", () => {
    const text = transcript(record());
    expect(text).toContain("> Ett ledd mangler.");
    expect(text).toContain('1. «Her er arbeidet ditt.»');
    expect(text).not.toContain("«Fyll inn.»");
    expect(text).toContain("Avvist av koden (handling)");
    expect(text).toContain("[Tavla nå]");
  });
});
