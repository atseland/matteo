import { describe, expect, it } from "vitest";
import { answerProblem, limitProblem, parseAddress, parseStep, type Step } from "./lang";

/** E1 from the design (the product rule from a photo), as the tutor writes it. */
const E1 = [
  {
    overskrift: "Finn u og v",
    si: "Slik leste jeg arket ditt. Her er u og v.",
    gjør: [
      { type: "elevarbeid", id: "e", linjer: ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"] },
      { type: "roller", sett: { u: "x^2", v: "e^x", "u'": "2*x", "v'": "e^x" } },
    ],
  },
  {
    overskrift: "Bruk regelen",
    si: "Produktregelen har to ledd, ett for hver faktor som deriveres.",
    gjør: [{ type: "utregning", id: "r", plass: "høyre", linjer: [{ uttrykk: "(u*v)'=u'*v+u*v'", rolle: "regel" }] }],
  },
  { si: "Svaret ditt er det første leddet, u′·v.", gjør: [{ type: "pil", fra: "e.2[2*x*e^x]", til: "r.1[u'*v]" }] },
  { si: "Hva blir det andre leddet, u·v′?", gjør: [{ type: "luke", id: "l", i: "e", uttrykk: "f'(x)=2*x*e^x+□", fasit: "x^2*e^x" }] },
];

const steps = (input: unknown[]): Step[] =>
  input.map((s) => {
    const r = parseStep(s);
    if (!r.ok) throw new Error(r.message);
    return r.step;
  });

describe("the board language", () => {
  it("reads the design's E1 answer", () => {
    const parsed = steps(E1);
    expect(parsed[0].gjør[0]).toMatchObject({ type: "elevarbeid" });
    expect(answerProblem(parsed)).toBeNull();
  });

  it("leaves the photo's sheet to the upload: a step can't make student work «from the photo»", () => {
    const photo = parseStep({ si: "x", gjør: [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2"], kilde: "bilde" }] });
    expect(photo.ok).toBe(false);
    if (!photo.ok) expect(photo.message).toMatch(/bilde/);
    expect(parseStep({ si: "x", gjør: [{ type: "elevarbeid", id: "e", linjer: ["f(x)=x^2"], kilde: "tekst" }] }).ok).toBe(true);
  });

  it("accepts a line as a bare expression, and a graph with the default id", () => {
    const [s] = steps([{ si: "x", gjør: [{ type: "utregning", id: "a", linjer: ["(x^2-4)/(x-2)", { uttrykk: "x+2" }] }, { type: "graf", x: [0, 4] }] }]);
    expect(s.gjør[0]).toMatchObject({ linjer: [{ uttrykk: "(x^2-4)/(x-2)" }, { uttrykk: "x+2" }] });
    expect(s.gjør[1]).toMatchObject({ id: "g" });
  });

  it("7: accepts a line that continues the one before it", () => {
    const [s] = steps([{ si: "x", gjør: [{ type: "utregning", id: "r", linjer: ["f(x)=(x+1)^2", "=x^2+2*x+1"] }, { type: "elevarbeid", id: "e", linjer: ["x^2=4", "=4"] }] }]);
    expect(s.gjør[0]).toMatchObject({ linjer: [{ uttrykk: "f(x)=(x+1)^2" }, { uttrykk: "=x^2+2*x+1" }] });
  });

  it("refuses with messages that say where and what", () => {
    const fail = (step: unknown) => {
      const r = parseStep(step);
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.message;
    };
    expect(fail({ si: "x", gjør: [{ type: "tegn", id: "a" }] })).toMatch(/gjør\[0\]/);
    expect(fail({ si: "x", gjør: [{ type: "utregning", id: "R", linjer: ["x"] }] })).toMatch(/gjør\[0\]\.id: id-en må være små bokstaver/);
    expect(fail({ si: "x", gjør: [{ type: "utregning", id: "r", linjer: ["2*x+"] }] })).toMatch(/kan ikke leses som et uttrykk/);
    expect(fail({ si: "x", gjør: [{ type: "utregning", id: "r", linjer: [{ uttrykk: "x", tex: "x" }] }] })).toMatch(/enten uttrykk eller tex/);
    expect(fail({ si: "x", gjør: [{ type: "luke", id: "l", i: "e", uttrykk: "f'(x)=2*x" }] })).toMatch(/nøyaktig én □/);
    expect(fail({ si: "x", gjør: [{ type: "ring", mål: "e.2[", tekst: "her" }] })).toMatch(/er ikke en adresse/);
    expect(fail({ si: "x", gjør: [{ type: "ring", mål: "e.2", farge: "rød" }] })).toMatch(/ukjente felt: farge/);
    expect(fail({ si: "x".repeat(221) })).toMatch(/si: teksten er lengre enn 220 tegn/);
    expect(fail({ si: "x", gjør: Array.from({ length: 11 }, () => ({ type: "tøm" })) })).toMatch(/høyst 10 handlinger/);
    expect(fail({ si: "x", gjør: [{ type: "punkt", id: "A", x: 1 }] })).toMatch(/enten på .* eller y/);
  });

  it("2: refuses a parameter or function id that would shadow a constant or a maths function", () => {
    const fail = (step: unknown) => {
      const r = parseStep(step);
      return r.ok ? "" : r.message;
    };
    expect(fail({ si: "x", gjør: [{ type: "parameter", id: "hh", verdi: 1 }] })).toBe("");
    expect(fail({ si: "x", gjør: [{ type: "parameter", id: "e", verdi: 1 }] })).toMatch(/gjør\[0\]\.id: .*e/);
    expect(fail({ si: "x", gjør: [{ type: "funksjon", id: "sin", uttrykk: "x" }] })).toMatch(/sin/);
    expect(fail({ si: "x", gjør: [{ type: "parameter", id: "x", verdi: 1 }] })).toMatch(/x/);
  });

  it("splits addresses into object, line and quoted term", () => {
    expect(parseAddress("e.2[2*x*e^x]")).toEqual({ object: "e", part: "2", del: "2*x*e^x" });
    expect(parseAddress("r.1[u'*v]")).toEqual({ object: "r", part: "1", del: "u'*v" });
    expect(parseAddress("g.f")).toEqual({ object: "g", part: "f" });
    expect(parseAddress("t.r3")).toEqual({ object: "t", part: "r3" });
    expect(parseAddress("e")).toEqual({ object: "e" });
    expect(parseAddress("e.2 [x]")).toBeNull();
  });
});

describe("limits in code", () => {
  it("over the answer: four steps, buttons last, not with a gap", () => {
    const four = steps([{ si: "a" }, { si: "b" }, { si: "c" }, { si: "d" }]);
    expect(answerProblem([...four, ...steps([{ si: "e" }])])).toMatch(/høyst 4 steg/);
    expect(answerProblem(steps([{ si: "a", valg: ["Ja", "Nei"] }, { si: "b" }]))).toMatch(/siste steg/);
    const both = steps([E1[3], { si: "Hva tror du?", valg: ["Ja", "Nei"] }]);
    expect(answerProblem(both)).toMatch(/luke og valg/);
  });

  it("on the board: fields, lines, marks and arrows", () => {
    const board = { fields: 6, lines: { e: 15 }, marks: 10, arrows: 3, graphObjects: 0, functions: 0 };
    const [s] = steps([
      {
        si: "x",
        gjør: [
          { type: "notat", id: "n", tekst: "Husk" },
          { type: "luke", id: "l", i: "e", uttrykk: "x=□" },
          { type: "ring", mål: "e.1" },
          { type: "pil", fra: "e.1", til: "e.2" },
          { type: "elevarbeid", id: "e", linjer: ["x", "y"] },
        ],
      },
    ]);
    expect(limitProblem(board, s.gjør[0])).toMatch(/høyst 6 felt/);
    expect(limitProblem(board, s.gjør[0], true)).toBeNull();
    expect(limitProblem(board, s.gjør[1])).toBeNull();
    expect(limitProblem({ ...board, lines: { e: 16 } }, s.gjør[1])).toMatch(/høyst 16 linjer i e/);
    expect(limitProblem(board, s.gjør[2])).toMatch(/høyst 10 merker/);
    expect(limitProblem({ ...board, marks: 0 }, s.gjør[3])).toMatch(/høyst 3 piler/);
    expect(limitProblem(board, s.gjør[4], true)).toBeNull();
    expect(limitProblem({ ...board, fields: 1 }, s.gjør[4])).toMatch(/høyst 16 linjer/);
  });
});
