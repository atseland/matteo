import { describe, expect, it } from "vitest";
import { createWaitTracker, type WaitStatus } from "./wait-steps";

function tracked() {
  const sent: WaitStatus[] = [];
  const tracker = createWaitTracker((s) => sent.push(s));
  /** The last list as «state label» lines. */
  const now = () => sent.at(-1)!.steps.map((s) => `${s.state} ${s.label}`);
  return { tracker, sent, now };
}

const source = { id: "u1", title: "Derivasjonsregler › Teori", kind: "teori", url: "https://ndla.no/x" };

describe("the steps while the student waits", () => {
  it("builds up through a turn with a search, the CAS and a graph", () => {
    const { tracker, sent, now } = tracked();
    tracker.start({ text: true, photo: false });
    expect(now()).toEqual(["active Slår opp i pensum", "todo Skriver svaret"]);
    tracker.retrieved(source);
    expect(now()).toEqual(["done Slo opp i pensum", "active Tenker gjennom spørsmålet", "todo Skriver svaret"]);
    expect(sent.at(-1)!.steps[0].source).toEqual(source);
    tracker.toolStart("cas");
    expect(now()).toEqual(["done Slo opp i pensum", "active Regner med CAS, så svaret blir kontrollert", "todo Skriver svaret"]);
    expect(sent.at(-1)!.busy).toBe(true);
    tracker.toolEnd("cas", true);
    tracker.toolStart("vis_graf");
    expect(now()).toEqual(["done Slo opp i pensum", "done Regnet med CAS", "active Tegner graf", "todo Skriver svaret"]);
    tracker.toolEnd("vis_graf", true);
    tracker.writes();
    expect(now()).toEqual(["done Slo opp i pensum", "done Regnet med CAS", "done Tegnet graf", "active Skriver svaret"]);
    expect(sent.at(-1)!.busy).toBe(false);
    const count = sent.length;
    tracker.writes();
    expect(sent).toHaveLength(count);
  });

  it("says it reads the photo until the model has done something, after the search", () => {
    const { tracker, now } = tracked();
    tracker.start({ text: true, photo: true });
    tracker.retrieved(source);
    expect(now()).toEqual(["done Slo opp i pensum", "active Leser bildet", "todo Skriver svaret"]);
    tracker.toolStart("cas");
    expect(now()[1]).toBe("done Leste bildet");
  });

  it("searches nothing for a photo without words", () => {
    const { tracker, now } = tracked();
    tracker.start({ text: false, photo: true });
    expect(now()).toEqual(["active Leser bildet", "todo Skriver svaret"]);
    tracker.retrieved(undefined);
    tracker.writes();
    expect(now()).toEqual(["done Leste bildet", "active Skriver svaret"]);
  });

  it("claims nothing a tool only failed at", () => {
    const { tracker, now } = tracked();
    tracker.start({ text: true, photo: false });
    tracker.retrieved(undefined);
    tracker.toolStart("vis_graf");
    tracker.toolEnd("vis_graf", false);
    expect(now()).toEqual(["done Slo opp i pensum", "active Tenker gjennom spørsmålet", "todo Skriver svaret"]);
    tracker.toolStart("cas");
    tracker.toolEnd("cas", true);
    tracker.toolStart("cas");
    tracker.toolEnd("cas", false);
    expect(now()).toContain("done Regnet med CAS");
  });

  it("keeps one step per kind, and says nothing about pointing", () => {
    const { tracker, now } = tracked();
    tracker.start({ text: true, photo: false });
    tracker.retrieved(source);
    tracker.writes();
    tracker.toolStart("pek");
    tracker.toolEnd("pek", true);
    tracker.toolStart("fagstoff");
    expect(now()).toEqual(["active Slår opp i pensum", "todo Skriver svaret"]);
  });
});
