import { describe, expect, it } from "vitest";
import { claimProblem, claimsCorrect } from "./claims";
import { emptyBoard, type BoardState } from "./state";

const board = (checks: ("ok" | "feil" | null)[]): BoardState => ({
  ...emptyBoard(),
  fields: [
    {
      kind: "elevarbeid",
      id: "e",
      column: "venstre",
      source: "tekst",
      confirmed: true,
      lines: checks.map((check, i) => ({ source: `x+${i}`, role: "elev", check, dels: [] })),
    },
  ],
});

describe("the claim guard", () => {
  const wrong = board([null, "feil"]);

  it.each([
    "Riktig!",
    "Helt riktig, godt jobbet.",
    "Svaret ditt er riktig.",
    "Du har helt rett.",
    "Det stemmer.",
    "Utregningen din er korrekt.",
    "Du har gjort alt riktig.",
    "Linje 2 er riktig.",
    "Den andre linja stemmer.",
    "Siste linje holder.",
  ])("refuses «%s» when a line of the student's work doesn't hold", (text) => {
    expect(claimProblem([text], wrong)).not.toBeNull();
  });

  it.each([
    "Du har derivert x² riktig, men ett ledd mangler.",
    "Er linje 2 riktig?",
    "Linje 2 er ikke helt riktig.",
    "Første linje er riktig.",
    "Det er riktig å starte med produktregelen her.",
    "Bra forsøk!",
  ])("lets «%s» through", (text) => {
    expect(claimProblem([text], wrong)).toBeNull();
  });

  it("says nothing when the student's work holds", () => {
    expect(claimProblem(["Riktig!"], board([null, "ok"]))).toBeNull();
    expect(claimProblem(["Riktig!"], emptyBoard())).toBeNull();
  });

  it("knows which texts claim something is right", () => {
    expect(claimsCorrect("Helt riktig!")).toBe(true);
    expect(claimsCorrect("Linje 2 stemmer.")).toBe(true);
    expect(claimsCorrect("La oss se på regelen.")).toBe(false);
  });
});
