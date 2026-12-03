import { existsSync } from "node:fs";
import { createModels, type Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { boardViewSchema } from "../content";
import { applyOps, boardStepSchema, EMPTY_VIEW, type BoardStep } from "../stream";
import { budgetedCas, casBudget } from "./budget";
import { openBoardSession, type BoardTurnState } from "./extension";
import { giacCas } from "./giac";
import { boardView, emptyBoard, emptySecrets } from "./state";
import { memoryBoardStore, type BoardStore } from "./store";

/** E1 from the design: the product rule, with the student's work that misses a term. */
export const E1 = [
  "Du har derivert x² riktig, men ett ledd mangler.",
  `{"overskrift":"Finn u og v","si":"Slik leste jeg arket ditt. Her er u og v.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]},{"type":"roller","sett":{"u":"x^2","v":"e^x","u'":"2*x","v'":"e^x"}}]}`,
  `{"overskrift":"Bruk regelen","si":"Produktregelen har to ledd, ett for hver faktor som deriveres.","gjør":[{"type":"utregning","id":"r","plass":"høyre","linjer":[{"uttrykk":"(u*v)'=u'*v+u*v'","rolle":"regel"}]}]}`,
  `{"si":"Svaret ditt er det første leddet, $u'$ ganger $v$.","gjør":[{"type":"pil","fra":"e.2[2*x*e^x]","til":"r.1[u'*v]"}]}`,
  `{"si":"Hva blir det andre leddet, $uv'$?","gjør":[{"type":"luke","id":"l","i":"e","uttrykk":"f'(x)=2*x*e^x+□","fasit":"x^2*e^x"}]}`,
].join("\n");

const question: Message[] = [{ role: "user", content: "Jeg deriverte x^2*e^x og fikk 2x*e^x", timestamp: 0 }];

function setup(
  responses: FauxResponseStep[],
  board?: BoardTurnState,
  options: { save?: BoardStore["saveStep"]; casCalls?: number; mark?: (version: number | null) => void; chunk?: number } = {}
) {
  // One delta per message unless a test streams it in pieces (`chunk`, in faux tokens of 4 characters): only the
  // line still open when the message ends is read in parts.
  const size = options.chunk ?? 1_000_000;
  const faux = fauxProvider({ tokensPerSecond: 0, tokenSize: { min: size, max: size } });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(responses);
  const store = memoryBoardStore();
  const steps: BoardStep[] = [];
  const budget = casBudget(options.casCalls ?? 200);
  const open = openBoardSession({
    userId: "u",
    conversationId: "c",
    board: board ?? { board: emptyBoard(), secrets: emptySecrets() },
    emit: (e) => steps.push(e.step),
    deps: { cas: budgetedCas(giacCas(), budget), budget, store: options.save ? { saveStep: options.save } : store, answerId: "a", mark: options.mark, startedAt: performance.now() },
  });
  let text = "";
  const run = async () => {
    const result = await runTutorTurn({
      models,
      model: faux.getModel(),
      systemPrompt: "system",
      messages: question,
      onText: (d) => (text += d),
      extensions: [open.session],
    });
    await open.extension.settled();
    return result;
  };
  return { faux, store, steps, budget, run, text: () => text, ...open };
}

/** The steps as the model wrote them: each later part's operations joined to its step's first part. */
export function logical(steps: readonly BoardStep[]): BoardStep[] {
  const out: BoardStep[] = [];
  for (const s of steps) {
    const last = out.at(-1);
    if ((s.part ?? 1) > 1 && last) out[out.length - 1] = { ...last, ops: [...last.ops, ...s.ops], version: s.version };
    else out.push(s);
  }
  return out;
}

/** The text of the newest user message the model was given. */
const lastUser = (messages: readonly Message[]) => {
  const m = [...messages].reverse().find((x) => x.role === "user");
  return typeof m?.content === "string" ? m.content : (m?.content.map((c) => ("text" in c ? c.text : "")).join("") ?? "");
};

describe.skipIf(!existsSync(giacPath()))("the board extension (faux model, real Giac)", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("marks where each sentence starts in the answer, with the step it goes with (the first waits for the board)", async () => {
    const marks: { at: number; version: number | null }[] = [];
    let t: ReturnType<typeof setup> | null = null;
    t = setup([fauxAssistantMessage(E1)], undefined, { mark: (version) => marks.push({ at: t!.text().length, version }) });
    await t.run();
    const text = t.text();
    const piece = (i: number) => text.slice(marks[i].at, marks[i + 1]?.at ?? text.length).trim();
    // The sentence before the first step goes with it: the chat never runs ahead of the board. The first step is
    // shown in two parts (the student's work, then the roles), so the next step is version 3.
    expect(marks.map((m) => m.version)).toEqual([1, 1, 3, 4, 5]);
    expect(piece(0)).toBe("Du har derivert x² riktig, men ett ledd mangler.");
    expect(piece(1)).toBe("Slik leste jeg arket ditt. Her er u og v.");
    expect(piece(4)).toBe("Hva blir det andre leddet, $uv'$?");
  });

  it("runs E1: code rings the line that doesn't hold, resolves the quoted terms and keeps the fasit", async () => {
    let seen = { user: "" };
    const t = setup([
      (context) => {
        seen = { user: lastUser(context.messages) };
        return fauxAssistantMessage(E1);
      },
    ]);
    const result = await t.run();
    expect(result.failure).toBeUndefined();
    expect(seen.user).toMatch(/fikk 2x\*e\^x\n\n\[Tavla nå\] Tavla er tom\./);
    expect(t.text()).toBe(
      [
        "Du har derivert x² riktig, men ett ledd mangler.",
        "Slik leste jeg arket ditt. Her er u og v.",
        "Produktregelen har to ledd, ett for hver faktor som deriveres.",
        "Svaret ditt er det første leddet, $u'$ ganger $v$.",
        "Hva blir det andre leddet, $uv'$?",
      ].join("\n\n")
    );
    expect(t.extension.stats()).toMatchObject({ steps: 4, refused: [], corrections: 0 });
    // When the model had written the first step's line, and when code had checked and stored it.
    const { firstStepLineMs, firstStepMs } = t.extension.stats();
    expect(firstStepLineMs).toBeGreaterThanOrEqual(0);
    expect(firstStepMs).toBeGreaterThanOrEqual(firstStepLineMs!);
    // The first step in two parts: its actions one at a time, the roles with what follows them.
    expect(t.steps.map((s) => [s.version, s.n, s.part ?? null])).toEqual([
      [1, 1, 1],
      [2, 1, 2],
      [3, 2, null],
      [4, 3, null],
      [5, 4, null],
    ]);

    const [first, , third, fourth] = logical(t.steps);
    const e = first.ops.find((o) => o.op === "felt" && o.field.id === "e");
    expect(e?.op === "felt" && e.field.kind === "elevarbeid" && e.field.lines.map((l) => l.check)).toEqual([null, "feil"]);
    expect(first.ops).toContainEqual({ op: "merke", mark: { kind: "ring", id: "kode-e", target: "e.2", byCode: true } });
    expect(first.ops.some((o) => o.op === "forklaring" && o.legend.length === 4)).toBe(true);
    expect(third.ops).toEqual([{ op: "merke", mark: { kind: "pil", id: "m1", from: "e.2.h", to: "r.1.h.t1" } }]);
    expect(third.colours).toEqual([
      { math: "u'", slot: "1d" },
      { math: "v", slot: "2" },
    ]);
    expect(fourth.ops).toContainEqual({ op: "fokus", gap: "l" });
    const gapField = fourth.ops.find((o) => o.op === "felt");
    expect(gapField?.op === "felt" && gapField.enter).toEqual({ "e.3": "avdekk" });

    // What is sent validates, the steps rebuild the stored board, and the fasit never leaves the server.
    let view = EMPTY_VIEW;
    for (const step of t.steps) {
      expect(boardStepSchema.safeParse(step).success).toBe(true);
      view = applyOps(view, step.ops);
    }
    expect(boardViewSchema.parse(view)).toEqual(boardView(t.state.board));
    expect(JSON.stringify(t.steps)).not.toMatch(/fasit/);
    expect(t.state.secrets.gaps.l).toMatchObject({ fasit: "x^2*e^x", line: "e.3" });
    expect(t.store.steps).toHaveLength(5);
    // Each step carries the id it was stored under: what a pointing names (a version can be used again).
    expect(new Set(t.steps.map((s) => s.id)).size).toBe(5);
    for (const [i, step] of t.steps.entries()) {
      expect(step.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(t.store.steps[i].id).toBe(step.id);
    }
    expect(t.store.current.board.version).toBe(5);
  }, 60_000);

  it("stops at the first refused step and asks for one correction round with the reason and the board", async () => {
    let correction = "";
    const t = setup([
      fauxAssistantMessage(
        [
          "Vi ganger ut parentesen.",
          `{"si":"Først står uttrykket.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]}]}`,
          `{"si":"Så ganger vi ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2","x^2+1"]}]}`,
          `{"si":"Dette skal aldri leses.","gjør":[]}`,
        ].join("\n")
      ),
      (context) => {
        correction = lastUser(context.messages);
        return fauxAssistantMessage(`{"si":"Så ganger vi ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2","x^2+2*x+1"]}]}`);
      },
    ]);
    await t.run();
    expect(correction).toMatch(/^\[Koden\] Steget «Så ganger vi ut\.» ble ikke vist: gjør\[0\] \(utregning\): linje 2 \(«x\^2\+1»\) holder ikke/);
    expect(correction).toContain("1 steg er alt vist");
    expect(correction).toContain("[Tavla nå] (versjon 1)");
    expect(t.text()).toBe("Vi ganger ut parentesen.\n\nFørst står uttrykket.\n\nSå ganger vi ut.");
    expect(t.text()).not.toContain("aldri");
    expect(t.extension.stats()).toMatchObject({ steps: 2, corrections: 1 });
    // The committed steps: the corrected line, not the refused one with the same sentence.
    expect(t.extension.shown().map((s) => (s.gjør[0] as { linjer: { uttrykk: string }[] }).linjer.at(-1)?.uttrykk)).toEqual(["(x+1)^2", "x^2+2*x+1"]);
    const r = t.state.board.fields[0];
    expect(r.kind === "utregning" && r.lines.map((l) => l.check)).toEqual([null, "ok"]);
  }, 60_000);

  it("gives one correction round only", async () => {
    const wrong = `{"si":"Feil igjen.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2","x^2+1"]}]}`;
    const t = setup([fauxAssistantMessage(wrong), fauxAssistantMessage(wrong), fauxAssistantMessage(wrong)]);
    await t.run();
    expect(t.faux.state.callCount).toBe(2);
    expect(t.extension.stats()).toMatchObject({ steps: 0, corrections: 1 });
    expect(t.extension.stats().refused).toHaveLength(2);
    expect(t.text()).toBe("");
  }, 60_000);

  it("names the terms a mark can quote when the quoted one isn't in the line", async () => {
    let correction = "";
    const t = setup([
      fauxAssistantMessage(
        `{"si":"Her er arket.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]},{"type":"ring","mål":"e.2[x^2*e^x]"}]}`
      ),
      (context) => {
        correction = lastUser(context.messages);
        return fauxAssistantMessage(`{"si":"Her er arket.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]}]}`);
      },
    ]);
    await t.run();
    expect(correction).toMatch(/«x\^2\*e\^x» står ikke i e\.2\. Deluttrykkene er: .*2\*x\*e\^x/);
    expect(t.extension.stats().steps).toBe(1);
  }, 60_000);

  it("refuses a sentence or a button that gives away an open gap's answer", async () => {
    const gap = `{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const t = setup([fauxAssistantMessage(`${gap}\nSvaret er $2x$.`), fauxAssistantMessage("Prøv selv.")]);
    await t.run();
    expect(t.extension.stats().reasons[0]).toMatch(/røper svaret i luka l/);
    expect(t.text()).toBe("Hva blir den deriverte?\n\nPrøv selv.");
  }, 60_000);

  it("refuses a gap whose fasit makes the teacher's line wrong", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Fyll inn.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"x"}]}`),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    expect(t.extension.stats().reasons[0]).toMatch(/med fasiten i luka holder ikke linja/);
  }, 60_000);

  it("refuses a sentence that calls the student's work right when code found a line that doesn't hold", async () => {
    const work = `{"si":"Riktig, alt stemmer.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]}]}`;
    const t = setup([fauxAssistantMessage(work), fauxAssistantMessage("Ok.")]);
    await t.run();
    expect(t.extension.stats().reasons[0]).toMatch(/sier at elevens arbeid er riktig, men koden fant at e\.2 ikke holder/);
  }, 60_000);

  it("holds «Riktig!» until the board shows the student's work, and refuses it when a line doesn't hold", async () => {
    const t = setup([
      fauxAssistantMessage(`Helt riktig!\n{"si":"Her er arket ditt.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2","f'(x)=x"]}]}`),
      fauxAssistantMessage("Se på linje 2."),
    ]);
    await t.run();
    expect(t.text()).toBe("Her er arket ditt.\n\nSe på linje 2.");
    expect(t.extension.stats()).toMatchObject({ steps: 1, corrections: 1 });
  }, 60_000);

  it("says a held «Riktig!» when the student's work holds", async () => {
    const t = setup([fauxAssistantMessage(`Helt riktig!\n{"si":"Her er arket ditt.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2","f'(x)=2*x"]}]}`)]);
    await t.run();
    expect(t.text()).toBe("Helt riktig!\n\nHer er arket ditt.");
  }, 60_000);

  it("refuses broken JSON, and skips the steps a correction round writes again from the start", async () => {
    const step = `{"si":"En graf.","gjør":[{"type":"graf","x":[-2,2]},{"type":"funksjon","id":"f","uttrykk":"x^2"}]}`;
    const next = `{"si":"Et notat.","gjør":[{"type":"notat","id":"n","tekst":"Husk parentesen."}]}`;
    const t = setup([fauxAssistantMessage(`${step}\n{"si":"halv`), fauxAssistantMessage(`${step}\n${next}\nFerdig.`)]);
    await t.run();
    expect(t.extension.stats().reasons[0]).toMatch(/ikke gyldig JSON/);
    expect(logical(t.steps).map((s) => s.si)).toEqual(["En graf.", "Et notat."]);
    expect(t.text()).toBe("En graf.\n\nEt notat.\n\nFerdig.");
  }, 60_000);

  it("shows a step again when the model writes it again in the same message, after a «tøm»", async () => {
    const step = `{"si":"Et felt.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]},{"type":"notat","id":"n","tekst":"Husk parentesen."}]}`;
    const clear = `{"si":"Vi begynner på nytt.","gjør":[{"type":"tøm"}]}`;
    for (const chunk of [1_000_000, 1, 7]) {
      const t = setup([fauxAssistantMessage(`${step}\n${clear}\n${step}`)], undefined, { chunk });
      await t.run();
      expect(t.extension.stats()).toMatchObject({ steps: 3, refused: [] });
      expect(t.state.board.fields.map((f) => f.id)).toEqual(["r", "n"]);
      expect(t.text()).toBe("Et felt.\n\nVi begynner på nytt.\n\nEt felt.");
    }
  }, 60_000);

  it("computes what a graph, a table, a sign chart and a number line show (E3, E7)", async () => {
    const t = setup([
      fauxAssistantMessage(
        [
          `{"si":"Grafen har et hull.","gjør":[{"type":"graf","x":[0,4]},{"type":"funksjon","id":"f","uttrykk":"(x^2-4)/(x-2)"},{"type":"hull","id":"H","kurve":"f","x":2},{"type":"punkt","id":"P","x":1,"på":"f"}]}`,
          `{"si":"Tabellen viser f(x) fra begge sider.","gjør":[{"type":"tabell","id":"t","variabel":"x","verdier":[1.9,1.99,2,2.01],"kolonner":[{"navn":"f(x)","uttrykk":"f(x)"}]},{"type":"flytt","punkt":"P","til":1.99,"sekunder":3}]}`,
          `{"si":"Fortegnet til den deriverte.","gjør":[{"type":"fortegnslinje","id":"fl","uttrykk":"3*x^2-3","navn":"f'(x)"},{"type":"tallinje","id":"tl","ulikhet":"x^2-4<0"}]}`,
        ].join("\n")
      ),
    ]);
    await t.run();
    expect(t.extension.stats().refused).toEqual([]);
    const v = boardView(t.state.board);
    const g = v.fields.find((f) => f.kind === "graf");
    expect(g?.kind === "graf" && g.objects).toEqual([
      { kind: "kurve", id: "f", giac: "(x^2-4)/(x-2)", label: expect.stringContaining("\\frac") },
      { kind: "hull", id: "H", curve: "f", x: 2, y: 4 },
      { kind: "punkt", id: "P", x: 1.99, y: 3.99, on: "f" },
    ]);
    const table = v.fields.find((f) => f.kind === "tabell");
    expect(table?.kind === "tabell" && table.rows.map((r) => [r.x, r.cells[0]])).toEqual([
      ["1{,}9", "3{,}9"],
      ["1{,}99", "3{,}99"],
      ["2", "\\text{udefinert}"],
      ["2{,}01", "4{,}01"],
    ]);
    const signs = v.fields.find((f) => f.kind === "fortegnslinje");
    expect(signs?.kind === "fortegnslinje" && signs.points).toEqual(["-1", "1"]);
    expect(signs?.kind === "fortegnslinje" && signs.rows.at(-1)).toMatchObject({ signs: ["+", "-", "+"], at: ["0", "0"] });
    const line = v.fields.find((f) => f.kind === "tallinje");
    expect(line?.kind === "tallinje" && line.intervals).toEqual([{ from: -2, to: 2, openFrom: true, openTo: true }]);
    expect(logical(t.steps)[1].ops).toContainEqual({ op: "flytt", graph: "g", point: "P", from: 1, to: 1.99, seconds: 3 });
  }, 60_000);

  it("refuses a hole where the curve is defined", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Et hull.","gjør":[{"type":"funksjon","id":"f","uttrykk":"x^2"},{"type":"hull","id":"H","kurve":"f","x":1}]}`),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    expect(t.extension.stats().reasons[0]).toMatch(/definert i x = 1, så der er det ikke noe hull/);
  }, 60_000);

  it("continues on the board stored from an earlier answer", async () => {
    const first = setup([fauxAssistantMessage(E1)]);
    await first.run();
    const later = setup([fauxAssistantMessage(`{"si":"Se på pila.","gjør":[{"type":"uthev","mål":"m1"}]}`)], first.store.current, { save: memoryBoardStore(first.store.current).saveStep });
    await later.run();
    expect(later.extension.stats().reasons).toEqual([]);
    expect(later.steps[0]).toMatchObject({ version: 6, n: 1, ops: [{ op: "uthev", target: "m1" }] });
  }, 60_000);
  it("publishes a step only after it is stored, and stops the board when a write fails", async () => {
    const save = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const t = setup(
      [
        fauxAssistantMessage(
          [
            `{"si":"Første.","gjør":[{"type":"notat","id":"a","tekst":"en"}]}`,
            `{"si":"Andre.","gjør":[{"type":"notat","id":"b","tekst":"to"}]}`,
            `{"si":"Tredje.","gjør":[{"type":"notat","id":"c","tekst":"tre"}]}`,
          ].join("\n")
        ),
        fauxAssistantMessage("Skal ikke komme."),
      ],
      undefined,
      { save }
    );
    await t.run();
    expect(t.steps.map((s) => s.si)).toEqual(["Første."]);
    expect(t.text()).toBe("Første.");
    expect(t.faux.state.callCount).toBe(1);
    expect(t.extension.stats()).toMatchObject({ steps: 1, refused: ["lagring"], corrections: 0 });
    // The board in memory is the stored one: the step that wasn't written is not on it.
    expect(t.state.board.version).toBe(1);
    expect(save).toHaveBeenCalledTimes(2);
  }, 60_000);

  it("keeps to the answer's CAS budget: checks without budget show without ✓, values without budget are refused", async () => {
    const t = setup(
      [
        fauxAssistantMessage(
          [
            `{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2","x^2+2*x+1"]}]}`,
            `{"si":"En tabell.","gjør":[{"type":"tabell","id":"t","variabel":"x","verdier":[1,2,3,4],"kolonner":[{"navn":"y","uttrykk":"x^2"}]}]}`,
          ].join("\n")
        ),
      ],
      undefined,
      { casCalls: 0 }
    );
    await t.run();
    const r = t.state.board.fields[0];
    expect(r.kind === "utregning" && r.lines.map((l) => l.check)).toEqual([null, "uavklart"]);
    expect(t.extension.stats().refused).toEqual(["budsjett"]);
    // Out of budget, a correction round can't help.
    expect(t.faux.state.callCount).toBe(1);
  }, 60_000);

  it("stops reading an answer with more lines than an answer may have", async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `Setning ${i + 1}.`).join("\n");
    const t = setup([fauxAssistantMessage(lines)]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lengde"]);
    expect(t.text().split("\n\n").length).toBeLessThan(40);
  }, 60_000);

  it("refuses any newly shown text that gives away an open gap's answer, a task field included", async () => {
    const gap = `{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const task = `{"si":"Her er oppgaven.","gjør":[{"type":"oppgave","id":"o","tekst":"Svaret er $2x$."}]}`;
    const t = setup([fauxAssistantMessage(`${gap}\n${task}`), fauxAssistantMessage("Prøv selv.")]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lekk"]);
    expect(logical(t.steps)).toHaveLength(1);
  }, 60_000);

  it("refuses a gap whose answer the board already shows", async () => {
    const note = `{"si":"Et notat.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"notat","id":"n","tekst":"Husk: $2x$."}]}`;
    const gap = `{"si":"Hva blir den deriverte?","gjør":[{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const t = setup([fauxAssistantMessage(`${note}\n${gap}`), fauxAssistantMessage("Ok.")]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lekk"]);
  }, 60_000);

  it("logs reason codes and counts, never the tutor's or the student's maths", async () => {
    const logs: string[] = [];
    const spies = (["warn", "error", "info", "log"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a.join(" "))));
    try {
      const t = setup([
        fauxAssistantMessage(`{"si":"Hemmelig setning.","gjør":[{"type":"utregning","id":"r","linjer":["(x+7)^2","x^2+49"]}]}`),
        fauxAssistantMessage(`{"si":"Annen hemmelighet.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^3","f'(x)=x^9"]},{"type":"ring","mål":"e.2[x^5]"}]}`),
      ]);
      await t.run();
      expect(t.extension.stats().refused).toEqual(["handling", "handling"]);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) expect(line).not.toMatch(/Hemmelig|hemmelighet|x\^|\+49|x\+7/);
  }, 60_000);

  it("checks every line after the first in a calculation, whatever role the tutor gives it", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2",{"uttrykk":"x^2+1","rolle":"gitt"}]}]}`),
      fauxAssistantMessage(`{"si":"En regel.","gjør":[{"type":"utregning","id":"r","linjer":[{"uttrykk":"(x+1)^2=x^2+1","rolle":"regel"}]}]}`),
    ]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["handling", "handling"]);
    expect(t.steps).toHaveLength(0);
  }, 60_000);

  it("keeps a rule with symbols unchecked, and checks a «rule» in x as an identity", async () => {
    const t = setup([
      fauxAssistantMessage(
        `{"si":"Regler.","gjør":[{"type":"utregning","id":"r","linjer":[{"uttrykk":"(u*v)'=u'*v+u*v'","rolle":"regel"},{"uttrykk":"(x+1)^2=x^2+2*x+1","rolle":"regel"}]}]}`
      ),
    ]);
    await t.run();
    const r = t.state.board.fields[0];
    expect(r.kind === "utregning" && r.lines.map((l) => [l.role, l.check])).toEqual([
      ["regel", null],
      ["regel", "ok"],
    ]);
  }, 60_000);

  it("keeps the points where the expression as written is undefined, and reads ≠ (number line, sign chart)", async () => {
    const t = setup([
      fauxAssistantMessage(
        `{"si":"Løsningene.","gjør":[{"type":"tallinje","id":"a","ulikhet":"(x^2-4)/(x-2)>0"},{"type":"tallinje","id":"b","ulikhet":"x!=0"},{"type":"fortegnslinje","id":"fl","uttrykk":"(x^2-4)/(x-2)"}]}`
      ),
    ]);
    await t.run();
    expect(t.extension.stats().refused).toEqual([]);
    const v = boardView(t.state.board);
    const a = v.fields.find((f) => f.id === "a");
    expect(a?.kind === "tallinje" && a.intervals).toEqual([
      { from: -2, to: 2, openFrom: true, openTo: true },
      { from: 2, to: null, openFrom: true, openTo: true },
    ]);
    const b = v.fields.find((f) => f.id === "b");
    expect(b?.kind === "tallinje" && b.intervals).toEqual([
      { from: null, to: 0, openFrom: true, openTo: true },
      { from: 0, to: null, openFrom: true, openTo: true },
    ]);
    const fl = v.fields.find((f) => f.id === "fl");
    expect(fl?.kind === "fortegnslinje" && fl.points).toEqual(["-2", "2"]);
    expect(fl?.kind === "fortegnslinje" && fl.rows.at(-1)?.at).toEqual(["0", "×"]);
  }, 60_000);

  it("guards every label the board shows, a table's header included", async () => {
    const gap = `{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const table = `{"si":"En tabell.","gjør":[{"type":"tabell","id":"t","variabel":"x","verdier":[1],"kolonner":[{"navn":"2*x","uttrykk":"x"}]}]}`;
    const t = setup([fauxAssistantMessage(`${gap}\n${table}`), fauxAssistantMessage("Ok.")]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lekk"]);
    expect(logical(t.steps)).toHaveLength(1);
  }, 60_000);

  it("withholds text when the check against an open gap can't run", async () => {
    const first = setup([
      fauxAssistantMessage(`{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`),
    ]);
    await first.run();
    const later = setup(
      [fauxAssistantMessage(`Svaret er $2x$.\n{"si":"Her er oppgaven.","gjør":[{"type":"oppgave","id":"o","tekst":"Svaret er $2x$."}]}`)],
      first.store.current,
      { save: memoryBoardStore(first.store.current).saveStep, casCalls: 0 }
    );
    await later.run();
    expect(later.text()).toBe("");
    expect(later.steps).toEqual([]);
    expect(later.extension.stats().refused).toEqual(["budsjett"]);
  }, 60_000);

  it("checks a «rule» that uses a function the calculation defined", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Regel.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=(x+1)^2",{"uttrykk":"f(x)=x^2+1","rolle":"regel"}]}]}`),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["handling"]);
  }, 60_000);

  it("reads zero as zero on a number line, and refuses a domain it can't establish", async () => {
    const t = setup([
      fauxAssistantMessage(
        [
          `{"si":"Løsningene.","gjør":[{"type":"tallinje","id":"a","ulikhet":"x!=x"},{"type":"tallinje","id":"b","ulikhet":"x^2<=0"},{"type":"tallinje","id":"c","ulikhet":"x^2>=0"}]}`,
          `{"si":"Mer.","gjør":[{"type":"tallinje","id":"d","ulikhet":"sqrt(x)^2<0"}]}`,
        ].join("\n")
      ),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    const v = boardView(t.state.board);
    const line = (id: string) => {
      const f = v.fields.find((x) => x.id === id);
      return f?.kind === "tallinje" ? { points: f.points.map((p) => [p.x, p.open]), intervals: f.intervals } : null;
    };
    expect(line("a")).toEqual({ points: [], intervals: [] });
    expect(line("b")).toEqual({ points: [[0, false]], intervals: [] });
    expect(line("c")).toEqual({ points: [], intervals: [{ from: null, to: null, openFrom: true, openTo: true }] });
    expect(t.extension.stats().refused).toEqual(["handling"]);
    expect(t.extension.stats().reasons[0]).toMatch(/definisjonsmengden/);
  }, 60_000);
});

/** A view without the gaps' instance keys (random per run), for comparing boards built in two runs. */
const keyless = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === "key" || k === "gapKey" ? undefined : x)));

describe.skipIf(!existsSync(giacPath()))("a step shown action by action as the model writes it", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  const E3 = [
    "Se hva f(x) nærmer seg.",
    `{"overskrift":"Nærm deg x = 2","si":"Grafen har et hull i x = 2.","gjør":[{"type":"graf","id":"g","x":[0,4]},{"type":"funksjon","id":"f","uttrykk":"(x^2-4)/(x-2)"},{"type":"hull","id":"H","kurve":"f","x":2}]}`,
    `{"si":"Hvilket tall nærmer f(x) seg?","gjør":[{"type":"uthev","mål":"g"}],"valg":["Et bestemt tall","Vet ikke"]}`,
  ].join("\n");

  it("stores and sends each action as it closes, with the sentence on the first part only", async () => {
    const marks: (number | null)[] = [];
    const t = setup([fauxAssistantMessage(E3)], undefined, { chunk: 1, mark: (v) => marks.push(v) });
    await t.run();
    expect(t.extension.stats()).toMatchObject({ steps: 2, refused: [], corrections: 0 });
    expect(t.steps.map((s) => [s.version, s.n, s.part ?? null, s.si])).toEqual([
      [1, 1, 1, "Grafen har et hull i x = 2."],
      [2, 1, 2, ""],
      [3, 1, 3, ""],
      [4, 2, null, "Hvilket tall nærmer f(x) seg?"],
    ]);
    // The heading goes with the first part, the buttons with the last step; a later part has neither.
    expect(t.steps[0].overskrift).toBe("Nærm deg x = 2");
    expect(t.steps[1].overskrift).toBeUndefined();
    expect(t.steps[3].valg).toEqual(["Et bestemt tall", "Vet ikke"]);
    // The first part draws the graph's frame; the curve and the hole come with the next parts.
    expect(t.steps[0].ops.map((o) => o.op)).toEqual(["felt"]);
    // The sentence before the first step waits for it, and each sentence is said once.
    expect(marks).toEqual([1, 1, 4]);
    expect(t.text()).toBe("Se hva f(x) nærmer seg.\n\nGrafen har et hull i x = 2.\n\nHvilket tall nærmer f(x) seg?");
    // The first content came before the step was whole.
    const { firstStepMs, firstFullStepMs } = t.extension.stats();
    expect(firstFullStepMs).toBeGreaterThanOrEqual(firstStepMs!);
    // What the evals count: the model's two steps, whole.
    expect(t.extension.shown().map((s) => s.gjør.length)).toEqual([3, 1]);
    for (const step of t.steps) expect(boardStepSchema.safeParse(step).success).toBe(true);
    expect(t.store.steps.map((s) => s.id)).toEqual(t.steps.map((s) => s.id));
  }, 60_000);

  it("builds the same board as the whole step, and the stored parts replay it", async () => {
    const whole = setup([fauxAssistantMessage(E3)]);
    await whole.run();
    // Action by action also when the line comes whole: the parts never depend on how the stream is cut.
    const shape = (steps: readonly BoardStep[]) => steps.map((s) => [s.version, s.n, s.part ?? null, s.si]);
    expect(shape(whole.steps)).toEqual([
      [1, 1, 1, "Grafen har et hull i x = 2."],
      [2, 1, 2, ""],
      [3, 1, 3, ""],
      [4, 2, null, "Hvilket tall nærmer f(x) seg?"],
    ]);
    for (const chunk of [1, 3, 17]) {
      const parts = setup([fauxAssistantMessage(E3)], undefined, { chunk });
      await parts.run();
      expect(shape(parts.steps)).toEqual(shape(whole.steps));
      expect(keyless(boardView(parts.state.board))).toEqual(keyless(boardView(whole.state.board)));
      let view = EMPTY_VIEW;
      for (const step of parts.store.steps) view = applyOps(view, step.ops);
      expect(view).toEqual(boardView(parts.store.current.board));
      expect(parts.extension.shown()).toEqual(whole.extension.shown());
    }
  }, 60_000);

  it("shows the same parts and refuses the same action whatever pieces the line comes in", async () => {
    // A valid action and an invalid one after it, in one piece or many: the valid one is shown, the other refused.
    const step = `{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]},{"type":"utregning","id":"s","linjer":["(x+1)^2","x^2+1"]},{"type":"notat","id":"m","tekst":"Slutt."}]}`;
    const runs = [];
    for (const chunk of [1_000_000, 1, 9, 40]) {
      const t = setup([fauxAssistantMessage(step), fauxAssistantMessage("Ok.")], undefined, { chunk });
      await t.run();
      runs.push({
        refused: t.extension.stats().refused,
        steps: t.steps.map((s) => [s.version, s.n, s.part ?? null]),
        fields: t.state.board.fields.map((f) => f.id),
        stored: t.store.steps.length,
      });
    }
    expect(runs[0]).toEqual({ refused: ["handling"], steps: [[1, 1, 1]], fields: ["r"], stored: 1 });
    for (const r of runs.slice(1)) expect(r).toEqual(runs[0]);
  }, 60_000);

  it("continues a broken-off step when the correction round writes only the rest", async () => {
    const step = `{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]},{"type":"utregning","id":"s","linjer":["(x+1)^2","x^2+1"]}]}`;
    const rest = `{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"s","linjer":["(x+1)^2","x^2+2*x+1"]}]}`;
    for (const chunk of [1_000_000, 1]) {
      const t = setup([fauxAssistantMessage(step), fauxAssistantMessage(rest)], undefined, { chunk });
      await t.run();
      expect(t.extension.stats()).toMatchObject({ steps: 1, refused: ["handling"], corrections: 1 });
      expect(t.steps.map((s) => [s.version, s.n, s.part])).toEqual([
        [1, 1, 1],
        [2, 1, 2],
      ]);
      expect(t.text()).toBe("Vi ganger ut.");
      expect(t.extension.shown()[0].gjør.map((a) => ("id" in a ? a.id : a.type))).toEqual(["r", "s"]);
    }
  }, 60_000);

  it("keeps the parts shown when a later action is refused, and asks the correction round only for the rest", async () => {
    let correction = "";
    const step = `{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]},{"type":"utregning","id":"s","linjer":["(x+1)^2","x^2+1"]},{"type":"notat","id":"m","tekst":"aldri"}]}`;
    const t = setup(
      [
        fauxAssistantMessage(step),
        (context) => {
          correction = lastUser(context.messages);
          // The correction repeats the start, as a model may: what is shown is not shown again.
          return fauxAssistantMessage(`{"si":"Vi ganger ut.","gjør":[{"type":"utregning","id":"r","linjer":["(x+1)^2"]},{"type":"utregning","id":"s","linjer":["(x+1)^2","x^2+2*x+1"]}]}`);
        },
      ],
      undefined,
      { chunk: 1 }
    );
    await t.run();
    expect(t.extension.stats()).toMatchObject({ steps: 1, refused: ["handling"], corrections: 1 });
    expect(correction).toMatch(/^\[Koden\] Resten av steget «Vi ganger ut\.» \(fra gjør\[1\]; det før står alt på tavla\) ble ikke vist: gjør\[1\] \(utregning\): linje 2/);
    expect(correction).toContain("[Tavla nå] (versjon 1)");
    // The first part stayed; the corrected action continues the same step; the sentence was said once.
    expect(t.steps.map((s) => [s.version, s.n, s.part])).toEqual([
      [1, 1, 1],
      [2, 1, 2],
    ]);
    expect(t.text()).toBe("Vi ganger ut.");
    expect(t.state.board.fields.map((f) => f.id)).toEqual(["r", "s"]);
    expect(JSON.stringify(t.steps)).not.toContain("aldri");
    expect(t.extension.shown()).toHaveLength(1);
    expect(t.extension.shown()[0].gjør).toHaveLength(2);
  }, 60_000);

  it("guards a later part against an open gap from an earlier part, and the sentence against a later gap", async () => {
    const leaksLater = `{"si":"Hva blir den deriverte?","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"},{"type":"oppgave","id":"o","tekst":"Svaret er $2x$."}]}`;
    const a = setup([fauxAssistantMessage(leaksLater), fauxAssistantMessage("Prøv selv.")], undefined, { chunk: 1 });
    await a.run();
    expect(a.extension.stats().refused).toEqual(["lekk"]);
    expect(a.steps.map((s) => s.part)).toEqual([1, 2]);
    expect(JSON.stringify(a.steps)).not.toContain("Svaret er");

    // The sentence went with the first part; a gap after it whose answer the sentence gives is not shown.
    const saysIt = `{"si":"Den deriverte blir $2x$.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const b = setup([fauxAssistantMessage(saysIt), fauxAssistantMessage("Ok.")], undefined, { chunk: 1 });
    await b.run();
    expect(b.extension.stats().refused).toEqual(["lekk"]);
    expect(b.steps).toHaveLength(1);
    expect(Object.keys(b.state.secrets.gaps)).toEqual([]);
  }, 60_000);

  it("shows roles and what follows them whole, so a gap can still ask for a derivative code worked out", async () => {
    const step = `{"si":"Her er arbeidet ditt og kjernen.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=e^(3*x^2)","f'(x)=e^(3*x^2)"]},{"type":"roller","sett":{"indre":"3*x^2"}},{"type":"luke","id":"l","i":"e","uttrykk":"f'(x)=e^(3*x^2)*□","fasit":"6*x"}]}`;
    const whole = setup([fauxAssistantMessage(step)]);
    await whole.run();
    expect(whole.extension.stats().reasons).toEqual([]);
    const t = setup([fauxAssistantMessage(step)], undefined, { chunk: 1 });
    await t.run();
    expect(t.extension.stats().reasons).toEqual([]);
    expect(t.steps.map((s) => [s.part, s.ops.some((o) => o.op === "forklaring")])).toEqual([
      [1, false],
      [2, true],
    ]);
    // The derivative code worked out is held back while it is the gap's answer: never in the legend shown.
    expect(JSON.stringify(t.steps)).not.toContain("6x");
    expect(keyless(boardView(t.state.board))).toEqual(keyless(boardView(whole.state.board)));
    expect(t.state.secrets.gaps.l).toMatchObject({ fasit: "6*x" });
  }, 60_000);

  it("says a sentence at once when code has already put something on the board, and at the end when no step comes", async () => {
    const marks: (number | null)[] = [];
    const t = setup([fauxAssistantMessage("Bare et svar.")], undefined, { mark: (v) => marks.push(v) });
    await t.run();
    expect(t.text()).toBe("Bare et svar.");
    expect(marks).toEqual([null]);
  }, 60_000);
});

describe.skipIf(!existsSync(giacPath()))("claims and gaps when a step is shown in parts", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("never says a step's «Riktig» before the student's work it rests on is checked", async () => {
    const step = `{"si":"Riktig, alt stemmer.","gjør":[{"type":"notat","id":"m","tekst":"Se her"},{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]}]}`;
    const t = setup([fauxAssistantMessage(step), fauxAssistantMessage("Se på linje 2.")], undefined, { chunk: 1 });
    await t.run();
    expect(t.extension.stats().refused).toEqual(["påstand"]);
    expect(t.steps).toEqual([]);
    expect(t.text()).toBe("Se på linje 2.");
  }, 60_000);

  it("holds a sentence's «Riktig!» until the whole step is checked, not just its first part", async () => {
    const answer = `Helt riktig!\n{"si":"Her er arket ditt.","gjør":[{"type":"notat","id":"m","tekst":"Se her"},{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2","f'(x)=x"]}]}`;
    const t = setup([fauxAssistantMessage(answer), fauxAssistantMessage("Se på linje 2.")], undefined, { chunk: 1 });
    await t.run();
    expect(t.steps.map((s) => s.part)).toEqual([1, 2]);
    expect(t.text()).not.toContain("riktig");
    expect(t.extension.stats().refused).toEqual(["påstand"]);
  }, 60_000);

  it("refuses a gap whose answer an earlier part showed, also when that part was erased", async () => {
    const step = `{"si":"Se på notatet.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"notat","id":"n","tekst":"Husk: $2x$."},{"type":"fjern","id":"n"},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`;
    const t = setup([fauxAssistantMessage(step), fauxAssistantMessage("Ok.")], undefined, { chunk: 1 });
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lekk"]);
    expect(Object.keys(t.state.secrets.gaps)).toEqual([]);
  }, 60_000);

  it("refuses a gap whose answer an earlier step of the answer showed and erased", async () => {
    const answer = [
      `{"si":"Se på notatet.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"notat","id":"n","tekst":"Husk: $2x$."}]}`,
      `{"si":"Fyll inn.","gjør":[{"type":"fjern","id":"n"},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"2*x"}]}`,
    ].join("\n");
    const t = setup([fauxAssistantMessage(answer), fauxAssistantMessage("Ok.")]);
    await t.run();
    expect(t.extension.stats().refused).toEqual(["lekk"]);
    expect(Object.keys(t.state.secrets.gaps)).toEqual([]);
  }, 60_000);
});
