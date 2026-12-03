import { describe, expect, it } from "vitest";
import { splitYourTurn } from "./your-turn";

describe("splitYourTurn", () => {
  it("takes the last «Din tur» paragraph, and what follows it, out of the answer", () => {
    const text = "Se på grafen.\n\n$$\\lim_{x\\to 2} f(x) = 4$$\n\n**Din tur:** Hvilken $y$-verdi nærmer du deg?\n\n$$f(1{,}9)$$";
    expect(splitYourTurn(text)).toEqual({
      body: "Se på grafen.\n\n$$\\lim_{x\\to 2} f(x) = 4$$",
      yourTurn: "Hvilken $y$-verdi nærmer du deg?\n\n$$f(1{,}9)$$",
    });
  });

  it("accepts the colon outside the bold, and an answer that is only the task", () => {
    expect(splitYourTurn("**Din tur**: Deriver $x^2$.")).toEqual({ body: "", yourTurn: "Deriver $x^2$." });
  });

  it("leaves answers without the lead-in alone, also when the words come in the middle of a paragraph", () => {
    expect(splitYourTurn("Bra! Nå er det din tur.")).toEqual({ body: "Bra! Nå er det din tur.", yourTurn: null });
    expect(splitYourTurn("Først **Din tur:** midt i.")).toEqual({ body: "Først **Din tur:** midt i.", yourTurn: null });
  });

  it("hides a lead-in that has streamed in before its text", () => {
    expect(splitYourTurn("Se på grafen.\n\n**Din tur:** ")).toEqual({ body: "Se på grafen.", yourTurn: null });
  });
});
