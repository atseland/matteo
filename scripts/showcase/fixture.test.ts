import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fixtureProblems, isLocalDatabase, reviewText } from "./fixture";

const limit = readFileSync(path.join(process.cwd(), "data/showcase/01-grenseverdier.json"), "utf8");

describe("the showcase export", () => {
  it("reads only a database on this machine", () => {
    expect(isLocalDatabase("postgres://u:p@localhost:5432/matteo_d2")).toBe(true);
    expect(isLocalDatabase("postgres://u:p@127.0.0.1/matteo")).toBe(true);
    expect(isLocalDatabase("postgres://u:p@db.example.com/matteo")).toBe(false);
    expect(isLocalDatabase("postgres://u:p@localhost.example.com/matteo")).toBe(false);
    expect(isLocalDatabase(undefined)).toBe(false);
    expect(isLocalDatabase("not a url")).toBe(false);
  });

  it("writes a fixture only if the app would load it", () => {
    expect(fixtureProblems(limit)).toEqual([]);
    const fixture = JSON.parse(limit);
    delete fixture.board.state.roles;
    expect(fixtureProblems(JSON.stringify(fixture))).toEqual([expect.stringMatching(/^The app would refuse the fixture/)]);
  });

  it("refuses a recording's own ids, an e-mail address and a local path", () => {
    const fixture = JSON.parse(limit);
    fixture.messages[0].content = "Se 3f2b9c1e-1111-4222-8333-444455556666, elev@example.no og /Users/meg/bilde.jpg";
    const problems = fixtureProblems(JSON.stringify(fixture));
    expect(problems.join("\n")).toMatch(/Ids left.*\n.*e-mail.*\n.*local path/);
  });

  it("prints every message's text for review", () => {
    const fixture = JSON.parse(limit);
    const text = reviewText(fixture);
    expect(text).toContain("# Eksempel: Grenseverdier");
    for (const m of fixture.messages) expect(text).toContain(m.content);
  });
});
