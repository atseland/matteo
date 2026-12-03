import { describe, expect, it } from "vitest";
import { parseExpr } from "./expr";
import { speak } from "./speech";
import { addressLine } from "./terms";

const say = (s: string, names: string[] = []) => {
  const p = parseExpr(s, { names: new Set(names), gap: true });
  if (!p.ok) throw new Error(p.message);
  return speak(p.node, new Set(names));
};

describe("speech", () => {
  it("reads terms in Norwegian from the tree", () => {
    expect(say("2*x*e^x")).toBe("2 x ganger e opphøyd i x");
    expect(say("x^2")).toBe("x i andre");
    expect(say("f'(x)=2*x+1")).toBe("f derivert av x er lik 2 x pluss 1");
    expect(say("(x^2-4)/(x-2)")).toBe("brøken med teller x i andre minus 4 og nevner x minus 2");
    expect(say("1/2")).toBe("en halv");
    expect(say("3/4*x")).toBe("tre fjerdedeler ganger x");
    expect(say("sqrt(x+1)")).toBe("kvadratroten av parentes x pluss 1 slutt parentes");
    expect(say("e^(3*x^2)")).toBe("e opphøyd i 3 x i andre, slutt eksponent");
    expect(say("ln(x)")).toBe("ln av x");
    expect(say("-(x+1)")).toBe("minus parentes x pluss 1 slutt parentes");
    expect(say("x<=2.5")).toBe("x er mindre enn eller lik 2,5");
    expect(say("(u*v)'")).toBe("den deriverte av u ganger v");
    expect(say("ytre'(indre(x))", ["ytre", "indre"])).toBe("ytre derivert av indre av x");
    expect(say("2*x+□")).toBe("2 x pluss luke");
    expect(say("x=2 or x=-2")).toBe("x er lik 2 eller x er lik minus 2");
    // 10: grouping is kept.
    expect(say("x-(y+z)")).toBe("x minus parentes y pluss z slutt parentes");
    expect(say("x+(y-z)")).toBe("x pluss parentes y minus z slutt parentes");
    // Re-check 7: a compound argument, base or exponent has spoken boundaries.
    expect(say("sin(x+1)")).not.toBe(say("sin(x)+1"));
    expect(say("sin(x+1)")).toBe("sinus til parentes x pluss 1 slutt parentes");
    expect(say("2^(3^x)")).not.toBe(say("(2^3)^x"));
    expect(say("e^(x^2)+1")).not.toBe(say("e^(x^2+1)"));
    const run = addressLine("a.1", "a-b+c", { dels: ["-b+c"] });
    expect(run.ok && run.line.terms[0].speech).toBe("a minus b pluss c");
  });

  it("refuses what it doesn't know how to read, rather than reading it wrong", () => {
    expect(say("int(x^2,x)")).toBeNull();
    expect(say("x+1.5e-5")).toBeNull();
    expect(say("sum(k,k,1,10)")).toBeNull();
  });
});
