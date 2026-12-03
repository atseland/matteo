import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { checkAnswer, checkHole, checkStep, definitions } from "./check";
import { parseExpr } from "./expr";
import { casSyntaxProblem, latexToGiac, numbersInTex, revealsAnswer, texProblem } from "./guard";
import { giacCas } from "./server/giac";

describe("the tex guard (shown ≠ computed)", () => {
  it("lets through numbers that stand in the line's Giac or the board's CAS values", () => {
    expect(texProblem("\\mathbb{R}\\setminus\\{2\\}", ["(x^2-4)/(x-2)"])).toBeNull();
    expect(texProblem("x \\in \\langle 1{,}5, \\infty \\rangle", ["1.5"])).toBeNull();
  });

  it("refuses a number code hasn't computed, HTML and macro commands, and $", () => {
    expect(texProblem("\\mathbb{R}\\setminus\\{3\\}", ["(x^2-4)/(x-2)"])).toMatch(/tallet 3 i tex-linja/);
    expect(texProblem("\\htmlData{t=e.1}{x}", [])).toMatch(/kommando/);
    expect(texProblem("\\def\\a{1}\\a", ["1"])).toMatch(/kommando/);
    expect(texProblem("\\textcolor{red}{x}", [])).toMatch(/kommando/);
    expect(texProblem("$x$", [])).toMatch(/\$/);
  });

  it("reads numbers as a Norwegian book writes them", () => {
    expect([...numbersInTex("2{,}5 + 250\\,000 + x_1")]).toEqual([2.5, 250000, 1]);
  });
});

describe("button and note text", () => {
  it("shows maths as LaTeX in $…$, never as CAS syntax", () => {
    expect(casSyntaxProblem("x^2*e^x")).toMatch(/CAS-syntaks/);
    expect(casSyntaxProblem("Mot sqrt(2)")).toMatch(/CAS-syntaks/);
    expect(casSyntaxProblem("$x^2 e^x$")).toBeNull();
    expect(casSyntaxProblem("Vet ikke")).toBeNull();
  });

  it("reads simple LaTeX back as Giac", () => {
    expect(latexToGiac("\\dfrac{\\ln 5}{2}")).toBe("((ln(5))/(2))");
    expect(latexToGiac("x^{2} e^{x}")).toBe("x^(2)*e^(x)");
    expect(latexToGiac("x^{2} \\cdot e^{x}")).toBe("x^(2) * e^(x)");
    expect(latexToGiac("\\int x\\,dx")).toBeNull();
  });
});

// The checks run on real Giac (scripts/fetch-giac.sh).
describe.skipIf(!existsSync(giacPath()))("step checks with Giac", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();

  it("E1: the student's f'(x) = 2x·eˣ doesn't hold against f, and the right one does", async () => {
    const defs = definitions(["f(x)=x^2*e^x"]);
    const wrong = await checkStep("f(x)=x^2*e^x", "f'(x)=2*x*e^x", cas, { defs });
    expect(wrong.status).toBe("feil");
    expect(wrong.detail).toMatch(/ulike verdier for x = /);
    expect(await checkStep("f(x)=x^2*e^x", "f'(x)=2*x*e^x+x^2*e^x", cas, { defs })).toMatchObject({ status: "ok" });
  }, 30_000);

  it("a chain and a continuation are checked side by side", async () => {
    const defs = definitions(["f(x)=x^2*e^x"]);
    expect((await checkStep(null, "f'(x)=(x^2)'*e^x+x^2*(e^x)'=2*x*e^x+x^2*e^x", cas, { defs })).status).toBe("ok");
    expect((await checkStep("f'(x)=(x^2)'*e^x+x^2*(e^x)'", "=2*x*e^x+x^2*e^x", cas)).status).toBe("ok");
    expect((await checkStep("f'(x)=(x^2)'*e^x+x^2*(e^x)'", "=2*x*e^x", cas)).status).toBe("feil");
    // Without f, a line with the same left side is compared with the one before it.
    expect((await checkStep("g'(x)=2*x+2*x", "g'(x)=4*x", cas)).status).toBe("ok");
  }, 30_000);

  it("E3: expression lines are checked as equal value, with the domain note", async () => {
    const step = await checkStep("(x^2-4)/(x-2)", "((x-2)*(x+2))/(x-2)", cas);
    expect(step).toMatchObject({ status: "ok" });
    expect(step.domain).toBeUndefined();
    const last = await checkStep("((x-2)*(x+2))/(x-2)", "x+2", cas);
    expect(last).toMatchObject({ status: "ok", domain: { variable: "x", excluded: ["2"] } });
    expect(last.detail).toContain("x ≠ 2");
    expect((await checkStep("(x^2-4)/(x-2)", "x-2", cas)).status).toBe("feil");
  }, 30_000);

  it("equations: the same solutions hold, a lost or a false solution doesn't", async () => {
    expect(await checkStep("2*x+3=7", "2*x=4", cas)).toMatchObject({ status: "ok", detail: "samme likning" });
    expect((await checkStep("2*x=4", "x=2", cas)).status).toBe("ok");
    expect((await checkStep("x^2=4", "x=2 or x=-2", cas)).status).toBe("ok");
    const lost = await checkStep("x^2=4", "x=2", cas);
    expect(lost.status).toBe("feil");
    expect(lost.detail).toMatch(/x = -2 løser forrige steg, men ikke det nye/);
    expect((await checkStep("e^(2*x)=5", "2*x=ln(5)", cas)).status).toBe("ok");
    expect((await checkStep("2*x+3=7", "2*x=10", cas)).status).toBe("feil");
  }, 30_000);

  it("leaves what it can't decide undecided, never false", async () => {
    expect((await checkStep("x^2<4", "x<2", cas)).status).toBe("uavklart");
    expect((await checkStep("x+y=3", "y=3-x", cas)).status).toBe("ok");
    expect((await checkStep("x+y=3", "x=1", cas)).status).toBe("uavklart");
    expect((await checkStep(null, "f(x)=x^2", cas)).status).toBe("uavklart");
    expect((await checkStep("(u*v)'=u'*v+u*v'", "=v*u'+u*v'", cas)).status).toBe("uavklart");
  }, 30_000);

  it("checks a gap's answer and a graph's hole", async () => {
    expect((await checkAnswer("x^2*e^x", "e^x*x^2", cas)).status).toBe("ok");
    expect((await checkAnswer("2*x*e^x", "x^2*e^x", cas)).status).toBe("feil");
    const curve = parseExpr("(x^2-4)/(x-2)");
    if (!curve.ok) throw new Error(curve.message);
    expect(await checkHole(curve.node, "2", cas)).toEqual({ ok: true, y: "4" });
    expect(await checkHole(curve.node, "1", cas)).toMatchObject({ ok: false });
    const pole = parseExpr("1/(x-2)");
    if (!pole.ok) throw new Error(pole.message);
    expect(await checkHole(pole.node, "2", cas)).toMatchObject({ ok: false, message: expect.stringContaining("asymptote") });
  }, 30_000);

  it("the answer guard stops the fasit in buttons and notes, by value and at the precision written", async () => {
    expect(await revealsAnswer(["Mot $x^2 e^x$", "Vet ikke"], "x^2*e^x", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["x^2*e^x"], "e^x*x^2", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["Prøv $\\frac{\\ln(5)}{2}$"], "ln(5)/2", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["Er x omtrent 0,80?"], "ln(5)/2", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["Måleren står på 3,99"], "4", cas)).toBeNull();
    expect(await revealsAnswer(["Over 1", "Under 1"], "ln(5)/2", cas)).toBeNull();
    expect(await revealsAnswer(["$2x e^x$"], "x^2*e^x", cas)).toBeNull();
  }, 30_000);
});
