import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseExample } from "./examples";

/** A fixture with the board v2 to change: example 01 as it is on disk. */
const limit = () => JSON.parse(readFileSync(path.join(process.cwd(), "data/showcase/01-grenseverdier.json"), "utf8"));

describe("a guest example's fixture", () => {
  it("may keep what the student pointed at on the board v2", () => {
    const fixture = limit();
    fixture.messages[2].ui = [
      {
        kind: "peking",
        phrase: [{ text: "Peker på " }, { latex: "x-1", say: "x minus 1", slot: "1" }, { text: " i linje 1" }],
        paths: ["s.1.l"],
        block: "<peking>{}</peking>",
      },
    ];
    expect(() => parseExample(fixture)).not.toThrow();
  });

  it("is refused when its board is missing a field the board needs", () => {
    const fixture = limit();
    delete fixture.board.state.roles;
    expect(() => parseExample(fixture)).toThrow(/roles/);
    const step = limit();
    delete step.board.steps[0].state.fields;
    expect(() => parseExample(step)).toThrow(/fields/);
  });

  it("is refused when a gap on the board isn't the one in its secrets", () => {
    const fixture = limit();
    const step = fixture.board.steps.find((s: { state: { fields: { lines?: { gap?: string }[] }[] } }) =>
      s.state.fields.some((f) => f.lines?.some((l) => l.gap))
    );
    expect(step).toBeDefined();
    const line = step.state.fields.flatMap((f: { lines?: { gapKey?: string; gap?: string }[] }) => f.lines ?? []).find((l: { gap?: string }) => l.gap);
    line.gapKey = "00000000-0000-4000-8000-000000000999";
    expect(() => parseExample(fixture)).toThrow(/er ikke den i fasiten/);
  });

  it("is refused when an open gap's secret has no gap on the board", () => {
    const fixture = limit();
    fixture.board.secrets.gaps.ekstra = { fasit: "1", line: "s.9", field: "s" };
    expect(() => parseExample(fixture)).toThrow(/står ikke på tavla/);
  });
});
