import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { getGiac, giacPath } from "@/lib/cas/giac";
import { assembleContext } from "@/lib/rag/context";
import { actionSchema, parseStep, type Action } from "../lang";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { BOARD_INSTRUCTIONS, boardInstructions } from "./instructions";
import { PHOTO_INSTRUCTIONS } from "./instructions-photo";
import { LineReader, type ReadItem } from "./reader";
import { emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

/** The catalogue's examples: «- name {json}», one per action. */
function catalogue(text: string): Map<string, unknown> {
  const section = text.slice(text.indexOf("### Handlingene"), text.indexOf("### Eksempel"));
  const out = new Map<string, unknown>();
  for (const line of section.split("\n")) {
    const m = /^- (\S+)[^{]*(\{.*\})$/.exec(line);
    if (m) out.set(m[1], JSON.parse(m[2]));
  }
  return out;
}

/** The worked example's lines after its heading: the opening sentence and the steps. */
function workedExample(text: string): ReadItem[] {
  const section = text.slice(text.indexOf("### Eksempel"), text.indexOf("### Pedagogikk"));
  const items: ReadItem[] = [];
  const reader = new LineReader((i) => items.push(i));
  reader.feed(section.split("\n").slice(1).join("\n"));
  reader.end();
  return items;
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

describe("the board instructions", () => {
  it("are short: under 1000 words, the catalogue and the practice rules included (the photo flow's section comes on top)", () => {
    expect(words(boardInstructions())).toBeGreaterThan(600);
    expect(words(boardInstructions())).toBeLessThanOrEqual(1000);
  });

  it("let the tutor close a task only when code found its answer gap right, never on its own reading of a chat answer", () => {
    const done = BOARD_INSTRUCTIONS.slice(BOARD_INSTRUCTIONS.indexOf("### Ferdig og øving"));
    expect(done).toContain("«oppgaven er ferdig» etter luka");
    expect(done).not.toMatch(/riktig svar i chatten\)/);
    expect(done).toMatch(/ikke ferdig, heller ikke etter svar i chatten/);
  });

  it("say how the student may answer a gap, and that a right gap answer doesn't make an earlier ringed line right (review 12)", () => {
    expect(BOARD_INSTRUCTIONS).toMatch(/leddet, høyresiden eller hele likningen/);
    expect(BOARD_INSTRUCTIONS).toMatch(/gjør ikke en innringet linje riktig/);
  });

  it("have exactly one example for every action of the board language", () => {
    const examples = catalogue(BOARD_INSTRUCTIONS);
    const types = actionSchema.options.map((o) => o.shape.type.value as string);
    expect([...examples.keys()].sort()).toEqual([...types].sort());
    for (const [name, example] of examples) {
      const parsed = actionSchema.safeParse(example);
      expect(parsed.success, `${name}: ${JSON.stringify(example)}`).toBe(true);
      expect((example as { type: string }).type).toBe(name);
    }
  });

  it("teach the v2 rules and none of the old ones", () => {
    for (const rule of ["overskrift", "Neste", "tøm", "Giac-syntaks", "elevarbeid", "fortegnslinje", "tallinje", "luke", "valg", "uten rødt"]) {
      expect(BOARD_INSTRUCTIONS).toContain(rule);
    }
    // «Din tur» appears only as what not to write; the old tools are gone.
    expect(BOARD_INSTRUCTIONS.match(/Din tur/g)).toHaveLength(1);
    expect(BOARD_INSTRUCTIONS).toContain("ingen overskrifter som «Din tur:»");
    for (const old of ["`tavle`", "vis_graf", "`pek`", "din_tur", "\\square", "`cas`"]) expect(BOARD_INSTRUCTIONS).not.toContain(old);
  });

  it("have the photo flow's section in its slot, at the end", () => {
    expect(BOARD_INSTRUCTIONS).toBe(boardInstructions({ photo: PHOTO_INSTRUCTIONS }));
    expect(BOARD_INSTRUCTIONS.endsWith(PHOTO_INSTRUCTIONS)).toBe(true);
    // The approved sheet already stands on the board: the instruction doesn't ask for it again.
    expect(BOARD_INSTRUCTIONS).toContain("Et ark fra bildet står alt på tavla som ark: skriv det ikke av på nytt.");
    expect(boardInstructions({ photo: "### Bildet\nX." })).toBe(`${boardInstructions()}\n\n### Bildet\nX.`);
    expect(boardInstructions({ photo: "  " })).toBe(boardInstructions());
  });
});

describe("the tutor's base prompt with the board v2", () => {
  const found = { units: [], concepts: [], videos: [] };

  it("leaves the v1 prompt exactly as it was without the board", () => {
    expect(assembleContext(found, []).system).toBe(assembleContext(found, [], { board: false }).system);
    expect(assembleContext(found, [], { mode: "image" }).system).toContain("lastet opp et bilde");
  });

  it("drops the v1 rules about the old board, «Din tur», LaTeX in the answer and the CAS tool", () => {
    const v1 = assembleContext(found, []).system;
    const v2 = assembleContext(found, [], { board: true }).system;
    for (const old of ["`tavle`", "vis_graf", "`pek`", "Din tur", "`cas`", "\\frac", "din_tur"]) {
      expect(v1).toContain(old);
      expect(v2).not.toContain(old);
    }
    expect(v2).toContain("Du er Matteo");
    expect(v2).toContain("<peking>");
    expect(v2).toContain("`fasit`");
    expect(v2.length).toBeLessThan(v1.length / 3);
    // The tutor never gets the photo with the board v2 (code reads it first), so the prompt has no photo mode.
    expect(assembleContext(found, [], { board: true, mode: "image", tutorName: "Mattea" }).system).toBe(assembleContext(found, [], { board: true, tutorName: "Mattea" }).system);
  });
});

describe.skipIf(!existsSync(giacPath()))("the instructions' examples on the engine (real Giac)", () => {
  afterAll(() => getGiac().close());
  const cas = giacCas();
  const examples = catalogue(BOARD_INSTRUCTIONS);

  /** What must stand on the board before an example can run (a graph for its objects, lines for its marks). */
  const e1 = [
    { type: "elevarbeid", id: "e", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"] },
    { type: "roller", sett: { u: "x^2", v: "e^x" } },
    { type: "utregning", id: "r", plass: "høyre", linjer: [{ uttrykk: "(u*v)'=u'*v+u*v'", rolle: "regel" }, "ln(e^(2*x))=2*x*ln(e)"] },
  ];
  const graph = [
    { type: "graf", id: "g", x: [-1, 5] },
    { type: "funksjon", id: "f", uttrykk: "(x^2-4)/(x-2)" },
  ];
  const points = [...graph, { type: "punkt", id: "A", x: 1, på: "f" }, { type: "punkt", id: "B", x: 3, på: "f" }];
  const context: Record<string, unknown[]> = {
    tabell: graph,
    notat: e1,
    funksjon: [{ type: "graf", id: "g", x: [-1, 5] }],
    hull: graph,
    punkt: graph,
    parameter: graph,
    linje: points,
    tangent: graph,
    segment: points,
    vektor: [{ type: "graf", id: "g", x: [-1, 5] }],
    område: graph,
    intervall: graph,
    asymptote: graph,
    verdi: [{ type: "graf", id: "g", x: [-1, 5] }, { type: "funksjon", id: "f", uttrykk: "x^2" }, { type: "parameter", id: "h", verdi: 1, glider: [0.01, 2] }],
    tusj: e1,
    ring: e1,
    stryk: e1,
    understrek: e1,
    pil: e1,
    lapp: e1,
    luke: e1.slice(0, 1),
    uthev: [...graph, { type: "tabell", id: "t", variabel: "x", verdier: [1.9, 2.1], kolonner: [{ navn: "f(x)", uttrykk: "f(x)" }] }],
    animer: [...graph, { type: "parameter", id: "h", verdi: 1, glider: [0.01, 2] }],
    flytt: points,
    fjern: points,
    tøm: e1,
    mangler: e1,
  };

  async function run(state: BoardState, secrets: BoardSecrets, gjør: unknown[], n: number) {
    const parsed = parseStep({ si: "Steget.", gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return executeStep(state, secrets, parsed.step, cas, { earlier: [], n });
  }

  it("runs every catalogue example on a board that has what it needs", async () => {
    for (const [name, example] of examples) {
      let state = emptyBoard();
      let secrets = emptySecrets();
      const before = context[name] ?? [];
      if (before.length) {
        const setup = await run(state, secrets, before, 1);
        expect(setup.ok, `${name} (setup): ${setup.ok ? "" : setup.message}`).toBe(true);
        if (!setup.ok) continue;
        state = setup.state;
        secrets = setup.secrets;
      }
      const outcome = await run(state, secrets, [example as Action], 2);
      expect(outcome.ok, `${name}: ${outcome.ok ? "" : outcome.message}`).toBe(true);
    }
  }, 60_000);

  it("runs the worked example as an answer, step by step", async () => {
    const items = workedExample(BOARD_INSTRUCTIONS);
    expect(items[0]).toMatchObject({ kind: "text" });
    const steps = items.filter((i) => i.kind === "step");
    expect(steps.length).toBeGreaterThanOrEqual(2);
    let state = emptyBoard();
    let secrets = emptySecrets();
    const earlier = [];
    for (const item of steps) {
      if (item.kind !== "step") continue;
      const parsed = parseStep(item.value);
      expect(parsed.ok, parsed.ok ? "" : parsed.message).toBe(true);
      if (!parsed.ok) return;
      const outcome = await executeStep(state, secrets, parsed.step, cas, { earlier, n: earlier.length + 1 });
      expect(outcome.ok, outcome.ok ? "" : outcome.message).toBe(true);
      if (!outcome.ok) return;
      earlier.push(parsed.step);
      state = outcome.state;
      secrets = outcome.secrets;
    }
  }, 30_000);
});
