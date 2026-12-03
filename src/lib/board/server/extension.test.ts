import { existsSync } from "node:fs";
import { createModels, type Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { boardViewSchema } from "../content";
import { applyOps, boardStepSchema, EMPTY_VIEW, type BoardStep } from "../stream";
import { openBoardSession, type BoardTurnState } from "./extension";
import { giacCas } from "./giac";
import { boardView, emptyBoard, emptySecrets } from "./state";
import { memoryBoardStore } from "./store";

/** E1 from the design: the product rule, with the student's work that misses a term. */
export const E1 = [
  "Du har derivert x² riktig, men ett ledd mangler.",
  `{"overskrift":"Finn u og v","si":"Slik leste jeg arket ditt. Her er u og v.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]},{"type":"roller","sett":{"u":"x^2","v":"e^x","u'":"2*x","v'":"e^x"}}]}`,
  `{"overskrift":"Bruk regelen","si":"Produktregelen har to ledd, ett for hver faktor som deriveres.","gjør":[{"type":"utregning","id":"r","plass":"høyre","linjer":[{"uttrykk":"(u*v)'=u'*v+u*v'","rolle":"regel"}]}]}`,
  `{"si":"Svaret ditt er det første leddet, $u'$ ganger $v$.","gjør":[{"type":"pil","fra":"e.2[2*x*e^x]","til":"r.1[u'*v]"}]}`,
  `{"si":"Hva blir det andre leddet, $uv'$?","gjør":[{"type":"luke","id":"l","i":"e","uttrykk":"f'(x)=2*x*e^x+□","fasit":"x^2*e^x"}]}`,
].join("\n");

const question: Message[] = [{ role: "user", content: "Jeg deriverte x^2*e^x og fikk 2x*e^x", timestamp: 0 }];

function setup(responses: FauxResponseStep[], board?: BoardTurnState) {
  const faux = fauxProvider({ tokensPerSecond: 0 });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(responses);
  const store = memoryBoardStore();
  const steps: BoardStep[] = [];
  const open = openBoardSession({
    userId: "u",
    conversationId: "c",
    board: board ?? { board: emptyBoard(), secrets: emptySecrets() },
    emit: (e) => steps.push(e.step),
    deps: { cas: giacCas(), store, answerId: "a" },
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
  return { faux, store, steps, run, text: () => text, ...open };
}

/** The text of the newest user message the model was given. */
const lastUser = (messages: readonly Message[]) => {
  const m = [...messages].reverse().find((x) => x.role === "user");
  return typeof m?.content === "string" ? m.content : (m?.content.map((c) => ("text" in c ? c.text : "")).join("") ?? "");
};

describe.skipIf(!existsSync(giacPath()))("the board extension (faux model, real Giac)", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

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
    expect(t.steps.map((s) => s.version)).toEqual([1, 2, 3, 4]);

    const [first, , third, fourth] = t.steps;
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
    expect(t.store.steps).toHaveLength(4);
    expect(t.store.current.board.version).toBe(4);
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
    expect(t.extension.stats().refused[0]).toMatch(/røper svaret i luka l/);
    expect(t.text()).toBe("Hva blir den deriverte?\n\nPrøv selv.");
  }, 60_000);

  it("refuses a gap whose fasit makes the teacher's line wrong", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Fyll inn.","gjør":[{"type":"utregning","id":"r","linjer":["f(x)=x^2"]},{"type":"luke","id":"l","i":"r","uttrykk":"f'(x)=□","fasit":"x"}]}`),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    expect(t.extension.stats().refused[0]).toMatch(/med fasiten i luka holder ikke linja/);
  }, 60_000);

  it("refuses a sentence that calls the student's work right when code found a line that doesn't hold", async () => {
    const work = `{"si":"Riktig, alt stemmer.","gjør":[{"type":"elevarbeid","id":"e","linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]}]}`;
    const t = setup([fauxAssistantMessage(work), fauxAssistantMessage("Ok.")]);
    await t.run();
    expect(t.extension.stats().refused[0]).toMatch(/sier at elevens arbeid er riktig, men koden fant at e\.2 ikke holder/);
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

  it("skips a step the provider sends again, and refuses broken JSON", async () => {
    const step = `{"si":"En graf.","gjør":[{"type":"graf","x":[-2,2]},{"type":"funksjon","id":"f","uttrykk":"x^2"}]}`;
    const t = setup([fauxAssistantMessage(`${step}\n${step}\n{"si":"halv`), fauxAssistantMessage("Ferdig.")]);
    await t.run();
    expect(t.steps).toHaveLength(1);
    expect(t.extension.stats().refused[0]).toMatch(/ikke gyldig JSON/);
    expect(t.text()).toBe("En graf.\n\nFerdig.");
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
    expect(t.steps[1].ops).toContainEqual({ op: "flytt", graph: "g", point: "P", from: 1, to: 1.99, seconds: 3 });
  }, 60_000);

  it("refuses a hole where the curve is defined", async () => {
    const t = setup([
      fauxAssistantMessage(`{"si":"Et hull.","gjør":[{"type":"funksjon","id":"f","uttrykk":"x^2"},{"type":"hull","id":"H","kurve":"f","x":1}]}`),
      fauxAssistantMessage("Ok."),
    ]);
    await t.run();
    expect(t.extension.stats().refused[0]).toMatch(/definert i x = 1, så der er det ikke noe hull/);
  }, 60_000);

  it("continues on the board stored from an earlier answer", async () => {
    const first = setup([fauxAssistantMessage(E1)]);
    await first.run();
    const later = setup([fauxAssistantMessage(`{"si":"Se på pila.","gjør":[{"type":"uthev","mål":"m1"}]}`)], first.store.current);
    await later.run();
    expect(later.steps[0]).toMatchObject({ version: 5, n: 1, ops: [{ op: "uthev", target: "m1" }] });
  }, 60_000);
});
