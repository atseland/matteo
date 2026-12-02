import { describe, it, expect } from "vitest";
import { assembleContext, type Message, type Retrieved } from "./context";
import type { RetrievedConcept, RetrievedUnit } from "./retrieve";

const unit: RetrievedUnit = {
  id: "ndla-26804#kjerneregelen/eksempel-1",
  docId: "ndla-26804",
  docTitle: "Kjerneregelen",
  headings: ["Kjerneregelen", "Eksempel 1"],
  role: "example",
  focus: "Deriver $f(x) = (4x-1)^2$.",
  context: "Deriver $f(x) = (4x-1)^2$.",
  sourceUrl: "https://ndla.no/r/matematikk-r1/kjerneregelen/5c79eaccb3",
  videos: [],
  exam: null,
  targets: ["chain-rule"],
  score: 1,
};

const examUnit: RetrievedUnit = {
  ...unit,
  id: "udir-r1-v24#del-1/oppgave-1",
  docId: "udir-r1-v24",
  docTitle: "Eksamen R1 våren 2024",
  headings: ["Del 1 – uten hjelpemidler", "Oppgave 1 (2 poeng)"],
  role: "exam",
  exam: { sitting: "r1-v24", aids: false },
};

const concept: RetrievedConcept = {
  id: "chain-rule",
  kind: "rule",
  label: "Kjerneregelen",
  summary: "Er $f(x) = g(u(x))$, er $f'(x) = g'(u) \\cdot u'(x)$.",
  anchor: null,
  keyDistinction: null,
  status: "must",
  prerequisites: [{ id: "derivative", label: "Den deriverte", summary: null }],
  misconceptions: [{ id: "chain-rule-missing-inner", label: "Glemmer den deriverte av kjernen", summary: "Eleven ganger ikke med $u'(x)$." }],
};

const found = (over: Partial<Retrieved> = {}): Retrieved => ({ units: [unit], concepts: [concept], videos: [], ...over });

describe("assembleContext", () => {
  it("includes the system prompt with Norwegian instructions", () => {
    const { system } = assembleContext(found(), []);
    expect(system).toContain("Du er Matteo");
    expect(assembleContext(found(), [], { tutorName: "Mattea" }).system).toContain("Du er Mattea");
    expect(system).toContain("norsk");
    expect(system).toContain("LaTeX");
  });

  it("gives the concepts with what they build on and the typical errors, as hypotheses", () => {
    const { system } = assembleContext(found(), []);
    expect(system).toContain("• Kjerneregelen (regel, må kunne)");
    expect(system).toContain("Bygger på: Den deriverte");
    expect(system).toContain("Typisk feil: Glemmer den deriverte av kjernen.");
    expect(system).toContain("hypoteser");
  });

  it("numbers the units with their title and kind, and says when an exam task allowed aids", () => {
    const { system } = assembleContext(found({ units: [unit, examUnit] }), []);
    expect(system).toContain("--- [1] Kjerneregelen › Eksempel 1 (eksempel) · id ndla-26804#kjerneregelen/eksempel-1 ---");
    expect(system).toContain("(eksamensoppgave våren 2024, uten hjelpemidler)");
    expect(system).toContain("Løs dem ikke for eleven");
  });

  it("offers videos with their links", () => {
    const { system } = assembleContext(
      found({ videos: [{ title: "Kjerneregelen", url: "https://players.brightcove.net/x", page: "Kjerneregelen" }] }),
      []
    );
    expect(system).toContain("- Kjerneregelen (fra «Kjerneregelen»): https://players.brightcove.net/x");
  });

  it("trims conversation history to maxHistoryMessages", () => {
    const history: Message[] = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Message ${i}`,
    }));
    const { messages } = assembleContext(found(), history, { maxHistoryMessages: 10 });
    expect(messages.length).toBe(10);
    expect(messages[0].content).toBe("Message 10");
  });

  it("never starts the history with an assistant message", () => {
    const history: Message[] = Array.from({ length: 11 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Message ${i}`,
    }));
    const { messages } = assembleContext(found(), history, { maxHistoryMessages: 10 });
    expect(messages[0]).toEqual({ role: "user", content: "Message 2" });
  });

  it("uses the image prompt in image mode", () => {
    const { system } = assembleContext(found(), [], { mode: "image" });
    expect(system).toContain("lastet opp et bilde");
    expect(system).toContain("Kjerneregelen");
  });

  it("asks for no citations when nothing was found", () => {
    const { system } = assembleContext({ units: [], concepts: [], videos: [] }, []);
    expect(system).toContain("Ikke oppgi kilder");
    expect(system).not.toContain("FAGSTOFF");
  });
});
