import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseStep, type Step } from "../../src/lib/board/lang";
import { failureCode, parseConfig, parseConfigs } from "./routes";
import {
  boardMathInChat,
  casSyntaxInChat,
  chatStats,
  decideChecks,
  latestRuns,
  parseCases,
  practiceChecks,
  reportRows,
  stepsOf,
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
  it("reads the repository's cases: E1–E8, a control without the board, and E1 with practice after it", () => {
    const cases = parseCases(readFileSync(path.join(import.meta.dirname, "../../evals/tutor-tavle.yaml"), "utf8"));
    expect(cases.map((c) => c.eksempel)).toEqual(["E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "kontroll", "E1 + øving"]);
    expect(cases.filter((c) => c.øving).map((c) => c.id)).toEqual(["e1-lignende"]);
    expect(cases.find((c) => c.id === "e0-takk")).toMatchObject({ faglig: false, forventer: { tavle: false } });
    // E3: a graph with the hole, a table or code's substitution, as the rubric says; E2: the gap asks for indre' or the
    // whole f'(x).
    expect(cases.find((c) => c.id === "e3-grenseverdi")?.forventer).toMatchObject({ handlinger: ["hull", "tabell", "innsetting"] });
    expect(cases.find((c) => c.id === "e3-grenseverdi")?.forventer.felt).toBeUndefined();
    expect(cases.find((c) => c.id === "e2-kjerneregel")?.forventer.luke_fasit).toEqual(["6*x", "6*x*e^(3*x^2)"]);
  });

  it("fills in the defaults: a maths case that expects the board, with no history", () => {
    const [c] = parseCases(yaml(`  - id: x\n    eksempel: E5\n    student: "Hei"\n    good: Kort.\n`));
    expect(c).toMatchObject({ faglig: true, history: [], forventer: { tavle: true } });
    // One fasit is a list of one.
    expect(parseCases(yaml(one))[0].forventer.luke_fasit).toEqual(["x^2*e^x"]);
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
  id: "r1",
  case: "e1",
  config: "m:low",
  chat: ["Ett ledd mangler.", "Her er arbeidet ditt."],
  steps: [
    { si: "Her er arbeidet ditt.", gjør: [{ type: "elevarbeid" }, { type: "roller" }], accepted: true, ops: 2 },
    { si: "Fyll inn.", gjør: [{ type: "luke" }], accepted: false, ops: 0 },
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
    const r = record({ steps: [{ si: "x", gjør: [{ type: "luke" }], accepted: false, ops: 0 }], codeRings: [1], gapFasits: ["2*x"] });
    expect(await decideChecks(c, r, equal)).toEqual({ tavle: false, felt: true, handlinger: false, luke_fasit: false, ring_elevlinje: false });
    // A committed step that changed nothing on the board is not board use.
    const empty = record({ steps: [{ si: "Se her.", gjør: [{ type: "roller" }], accepted: true, ops: 0 }] });
    expect(await decideChecks(c, empty, equal)).toMatchObject({ tavle: false, handlinger: false });
  });

  it("accepts any of the listed fasits", async () => {
    const [e2] = parseCases(yaml(one.replace('luke_fasit: "x^2*e^x"', 'luke_fasit: ["6*x", "6*x*e^(3*x^2)"]')));
    const equal = async (a: string, b: string) => a === b;
    expect((await decideChecks(e2, record({ gapFasits: ["6*x"] }), equal)).luke_fasit).toBe(true);
    expect((await decideChecks(e2, record({ gapFasits: ["6*x*e^(3*x^2)"] }), equal)).luke_fasit).toBe(true);
    expect((await decideChecks(e2, record({ gapFasits: ["6"] }), equal)).luke_fasit).toBe(false);
  });

  it("passes a chat-only case only without board steps", async () => {
    const [chatOnly] = parseCases(yaml(`  - id: t\n    eksempel: kontroll\n    faglig: false\n    student: "Takk"\n    forventer: { tavle: false }\n    good: Kort.\n`));
    const none = record({ steps: [] });
    expect(await decideChecks(chatOnly, none, async () => false)).toEqual({ tavle: true });
    expect(await decideChecks(chatOnly, record(), async () => false)).toEqual({ tavle: false });
  });
});

describe("the practice flow's checks", () => {
  const quiet = { chat: ["Produktregelen: deriver én faktor om gangen og legg sammen."], steps: [], refused: [], ms: { done: 900 } };
  it("pass when the task closed quietly, code offered and built a new task, and the tutor didn't solve it", () => {
    const checks = practiceChecks({ gapsAnswered: 1, closed: true, closing: quiet, offer: "produkt-exp", task: "Deriver …", msToBoard: 40, after: { ...quiet, leaks: false } });
    expect(Object.values(checks).every(Boolean)).toBe(true);
  });
  it("fail when the closing asks again with buttons, or the tutor gives the new task's answer away", () => {
    const asks = { ...quiet, steps: [{ si: "Hvilken linje?", gjør: [], valg: ["Ja", "Nei"], accepted: true, ops: 0 }] };
    const checks = practiceChecks({ gapsAnswered: 1, closed: true, closing: asks, offer: "produkt-exp", task: "Deriver …", msToBoard: 40, after: { ...quiet, leaks: true } });
    expect(checks).toMatchObject({ øving_avslutning: false, øving_etter: false, øving_ny_tavle: true });
  });
});

describe("the report", () => {
  it("has one row per configuration with validity, time, board use, ✓ and the judge", () => {
    const [c] = parseCases(yaml(one));
    const runs = [record({ checks: { tavle: true, felt: true, luke_fasit: false } }), record({ id: "rb", config: "b", refused: [], corrections: 0 })];
    const { header, rows } = reportRows([c], runs, [
      { run: "r1", case: "e1", config: "m:low", korrekthet: 2, lar_eleven_jobbe: 2, tavla_bærer: 1, chatten_i_takt: 2, pedagogikk: 1, kritisk_feil: false, begrunnelse: "" },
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
    // A verdict on another run of the same configuration and case doesn't count.
    const stale = reportRows([c], [record({ id: "r2" })], [{ run: "r1", case: "e1", config: "m:low", korrekthet: 2, lar_eleven_jobbe: 2, tavla_bærer: 2, chatten_i_takt: 2, pedagogikk: 2, kritisk_feil: false, begrunnelse: "" }]);
    expect(stale.rows[0].cells[stale.header.indexOf("dommer /10")]).toBe("–");
  });

  it("picks the newest run per configuration and case, also when it failed", () => {
    const runs = [record({ id: "a" }), record({ id: "b", failure: "rate_limit" }), record({ id: "c", config: "x" })];
    expect(latestRuns(runs).map((r) => r.id)).toEqual(["b", "c"]);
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

describe("the steps of an answer", () => {
  const step = (si: string, gjør: unknown[]): Step => {
    const parsed = parseStep({ si, gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.step;
  };
  const a = step("Her er arbeidet ditt.", [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2"] }]);
  const b = step("Her er arbeidet ditt.", [{ type: "tøm" }]);
  const raw = ["Se på tavla.\n" + JSON.stringify(a) + "\n" + JSON.stringify(b) + "\n"];

  it("are accepted only when the extension committed them, not when a sentence matches", () => {
    // b has the same sentence as a, but code refused it.
    const steps = stepsOf(raw, [a], [3]);
    expect(steps.map((s) => [s.accepted, s.ops])).toEqual([
      [true, 3],
      [false, 0],
    ]);
  });

  it("count the operations each committed step emitted", () => {
    expect(stepsOf(raw, [a, b], [3, 0]).map((s) => s.ops)).toEqual([3, 0]);
  });
});

describe("the tutor's routes in the evals", () => {
  it("allow only the developer's subscriptions: Codex (gpt-…) and the Claude Agent SDK (claude-…)", () => {
    expect(parseConfig("gpt-6.1-terra:low")).toEqual({ provider: "openai-codex", modelId: "gpt-6.1-terra", effort: "low" });
    expect(parseConfig("claude-sonnet-5-5")).toEqual({ provider: "claude-agent", modelId: "claude-sonnet-5-5" });
    for (const keyed of ["or/openai/gpt-oss-120b:free", "op/gpt-6.1-terra", "openai/gpt-6.1-terra", "gemini-3-pro", "anthropic/claude-sonnet-5-5"]) {
      expect(() => parseConfig(keyed), keyed).toThrow(/subscriptions/);
    }
    // One bad configuration refuses the whole run, before setup.
    expect(() => parseConfigs(["gpt-6.1-terra:low", "op/x"])).toThrow(/op\/x/);
  });

  it("record only a fixed failure code, never the provider's text", () => {
    expect(failureCode(new Error("429 Too Many Requests: rate limit for account acct_123"))).toBe("rate_limit");
    expect(failureCode(new Error("401 Unauthorized"))).toBe("auth");
    expect(failureCode(new Error("Request timed out"))).toBe("timeout");
    expect(failureCode(new Error("no model gpt-x at openai-codex"))).toBe("no_model");
    expect(failureCode("Something about the student's maths: x^2")).toBe("error");
  });
});
