import { describe, expect, it } from "vitest";
import { casMention, claimProblem, claimsCorrect, claimsOnlyAnswer } from "./claims";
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

describe("what a gap answered right backs (review 5)", () => {
  it("a short acknowledgement on its own, or a claim about the answer itself, and nothing more", () => {
    for (const ok of ["Riktig!", "Bra!", "Stemmer.", "Helt riktig!", "Ja, riktig.", "Svaret ditt er riktig.", "Svaret ditt i luka stemmer.", "Det du skrev i luka er riktig.", "Riktig! Kjerneregelen sier at du ganger med den indre deriverte."]) {
      expect(claimsOnlyAnswer([ok]), ok).toBe(true);
    }
    for (const more of ["Du har derivert riktig!", "Riktig, du har gjort det riktig.", "Alt er riktig.", "Linje 2 stemmer.", "Det er riktig, og resten av utregningen din stemmer også.", "Du har helt rett.", "Riktig! Utregningen din stemmer."]) {
      expect(claimsOnlyAnswer([more]), more).toBe(false);
    }
  });
});

describe("what the student is told about the checking", () => {
  it("never names the CAS: the tutor has checked it", () => {
    expect(casMention(["CAS viser at linje 2 holder."])).toMatch(/CAS/);
    expect(casMention(["Ifølge cas er dette riktig."])).not.toBeNull();
    expect(casMention(["Jeg har sjekket linje 2: den holder."])).toBeNull();
    // A word that only has the letters in it is not the CAS.
    expect(casMention(["Det er et casestudie.", "Vi bruker kjerneregelen."])).toBeNull();
  });
});
