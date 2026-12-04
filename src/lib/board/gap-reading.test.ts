import { describe, expect, it } from "vitest";
import { leftSideBefore, readGapAnswer } from "./gap-reading";

const E1 = "f'(x)=2*x*e^x+□";

const read = (source: string, typed: string, lhs?: string) => readGapAnswer(source, typed, { lhs });
const fills = (source: string, typed: string, lhs?: string) => read(source, typed, lhs)?.readings.map((r) => [r.kind, r.answer]);

describe("an answer to a gap", () => {
  it("reads the fragment first, and also the whole side when the gap is part of it", () => {
    expect(fills(E1, "x^2*e^x")).toEqual([
      ["luke", "x^2*e^x"],
      ["side", "x^2*e^x"],
    ]);
  });

  it("reads the whole right side as the fragment it fills, in any order of the other terms", () => {
    expect(fills(E1, "2xe^x+x^2e^x")?.[0]).toEqual(["luke", "x^2*e^x"]);
    expect(fills(E1, "x^2*e^x + 2*x*e^x")?.[0]).toEqual(["luke", "x^2*e^x"]);
    expect(read(E1, "2xe^x+x^2e^x")?.readings[0].filled).toBe("f'(x)=2*x*e^x+(x^2*e^x)");
  });

  it("reads the whole equation, with the line's own left side or just «=»", () => {
    expect(fills(E1, "f'(x)=2xe^x+x^2e^x")).toEqual([
      ["luke", "x^2*e^x"],
      ["side", "2*x*e^x+x^2*e^x"],
    ]);
    expect(fills(E1, "= 2x·e^x + x²·e^x")?.[0]).toEqual(["luke", "x^2*e^x"]);
    expect(read(E1, "f'(x)=2xe^x+x^2e^x")?.typed).toBe("f'(x)=2*x*e^x+x^2*e^x");
  });

  it("reads a whole side in another form as the side, written into the line as the student wrote it", () => {
    const reading = read(E1, "f'(x) = e^x(2x+x^2)");
    expect(reading?.readings).toEqual([{ kind: "side", answer: "e^x*(2*x+x^2)", filled: "f'(x)=e^x*(2*x+x^2)" }]);
  });

  it("reads a gap that is the whole right side: bare, with the left side, a decimal comma and x²", () => {
    expect(fills("x=□", "0,5")).toEqual([["luke", "0.5"]]);
    expect(fills("x=□", "x = 0,5")).toEqual([["luke", "0.5"]]);
    expect(fills("f'(x)=□", "x²")).toEqual([["luke", "x^2"]]);
    expect(fills("x=□", "ln(5)/2.")).toEqual([["luke", "ln(5)/2"]]);
  });

  it("reads a gap in a factor, and a minus term", () => {
    expect(fills("f'(x)=e^(3*x^2)*□", "e^(3x^2)*6x")?.[0]).toEqual(["luke", "6*x"]);
    expect(fills("g(x)=x^3-□", "x^3-2x")?.[0]).toEqual(["luke", "2*x"]);
    expect(fills("h(x)=sqrt(□)", "sqrt(x+1)")?.[0]).toEqual(["luke", "x+1"]);
  });

  it("reads a line that goes on from the one before, by the left side it goes on from", () => {
    expect(fills("=2*x*e^x+□", "x^2*e^x")?.[0]).toEqual(["luke", "x^2*e^x"]);
    expect(fills("=2*x*e^x+□", "f'(x)=2xe^x+x^2e^x", "f'(x)")?.[0]).toEqual(["luke", "x^2*e^x"]);
    expect(read("=2*x*e^x+□", "f'(x)=e^x*(2x+x^2)", "f'(x)")?.readings[0].filled).toBe("=e^x*(2*x+x^2)");
    expect(leftSideBefore(["f(x)=x^2*e^x", "f'(x)=2*x*e^x", "=2*x*e^x+□"], 2)).toBe("f'(x)");
    expect(leftSideBefore(["x^2", "=□"], 1)).toBeNull();
  });

  it("is no answer when it isn't maths, has another left side or another relation", () => {
    expect(read(E1, "hva er produktregelen?")).toBeNull();
    expect(read(E1, "vet ikke")).toBeNull();
    expect(read(E1, "g(x)=x^2*e^x")).toBeNull();
    expect(read(E1, "x^2*e^x > 0")).toBeNull();
    expect(read(E1, "a=b=c")).toBeNull();
    expect(read(E1, "□")).toBeNull();
    expect(read(E1, "x".repeat(201))).toBeNull();
    // An equation for a gap in a line with no «=» before it.
    expect(read("2*x+□", "y=3")).toBeNull();
  });
});
