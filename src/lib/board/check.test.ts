import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { checkAnswer, checkHole, checkStep, definitions } from "./check";
import { evaluate, numberNode, parseExpr, toCas } from "./expr";
import { giac } from "./cas";
import { parseRoles } from "./roles";
import { casSyntaxProblem, latexToGiac, numbersInTex, revealsAnswer, texProblem } from "./guard";
import type { CasText } from "./cas";
import { giacCas } from "./server/giac";

describe("the tex guard (shown ≠ computed)", () => {
  it("lets through numbers that stand in the line's Giac or the board's CAS values", () => {
    expect(texProblem("\\mathbb{R}\\setminus\\{2\\}", ["(x^2-4)/(x-2)"])).toBeNull();
    expect(texProblem("x \\in \\langle 1{,}5, \\infty \\rangle", ["1.5"])).toBeNull();
  });

  it("9: allows only known LaTeX commands, and reads numbers however they are written", () => {
    expect(texProblem("\\red{x}", [])).toMatch(/kommando/);
    expect(texProblem("\\color{red}x", [])).toMatch(/kommando/);
    expect(texProblem("\\mathbb{R}\\setminus\\{2\\}", ["2"])).toBeNull();
    expect(texProblem("x²", [])).toMatch(/tallet 2/);
    expect(texProblem("\\frac12", ["1"])).toMatch(/tallet 2/);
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
    // Not a polynomial, but ln of both (positive) sides: see «4c» below.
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
    // A fasit the tutor wrote unsimplified: an exponent like 2 − 1 is a number, not a domain code can't read (smoke 3).
    expect((await checkAnswer("6*x", "3*2*x^(2-1)", cas)).status).toBe("ok");
    expect((await checkAnswer("x", "x^(1/2+1/2)", cas)).status).toBe("ok");
    expect((await checkAnswer("sqrt(x)", "x^(3/2-1)", cas)).status).toBe("ok");
    const curve = parseExpr("(x^2-4)/(x-2)");
    if (!curve.ok) throw new Error(curve.message);
    expect(await checkHole(curve.node, "2", cas)).toMatchObject({ ok: true, y: "4" });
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
    // A number that is only part of a larger expression is not the answer; a value shown (a side, a word) is.
    expect(await revealsAnswer(["$f(x) = \\frac{x^{2}-4}{x-2}$"], "4", cas)).toBeNull();
    expect(await revealsAnswer(["Uttrykket (x^2-4)/(x-2) har et hull."], "4", cas)).toBeNull();
    expect(await revealsAnswer(["$x^4 - 2$"], "4", cas)).toBeNull();
    expect(await revealsAnswer(["$\\lim_{x \\to 2} f(x) = 4$"], "4", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["$f(2)=4$"], "4", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["Svaret er 4."], "4", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["$x \\approx 0{,}80$"], "ln(5)/2", cas)).toMatch(/viser svaret/);
    // 9: numbers written without braces or as superscripts.
    expect(await revealsAnswer(["Er det $\\frac12$?"], "1/2", cas)).toMatch(/viser svaret/);
    expect(await revealsAnswer(["Kanskje x²?"], "x^2", cas)).toMatch(/viser svaret/);
  }, 30_000);
});

// Review findings 1–6: `ok` needs proof; sampling only finds counterexamples.
describe.skipIf(!existsSync(giacPath()))("soundness of the step checks", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();

  it("1: agreement at sample points is not proof", async () => {
    expect((await checkAnswer("1", "1.0000000001", cas)).status).toBe("feil");
    expect((await checkStep("sin(x)=0", "x=0 or x=pi", cas)).status).toBe("uavklart");
  }, 30_000);

  it("2: an «or» equation is divided as a whole", async () => {
    expect((await checkStep("1=0", "x=0 or x=0", cas)).status).toBe("feil");
  }, 30_000);

  it("3: definedness comes from the line as written, not from Giac's simplified form", async () => {
    const lost = await checkStep("x=0", "x^2/x=0", cas);
    expect(lost.status).toBe("feil");
    expect(lost.detail).toMatch(/ikke definert/);
    expect((await checkStep("x", "x^2/x", cas)).domain).toEqual({ variable: "x", excluded: ["0"] });
    expect((await checkStep("ln(x^2)", "2*ln(x)", cas)).status).toBe("uavklart");
    const xx = parseExpr("x/x");
    if (!xx.ok) throw new Error(xx.message);
    expect(await checkHole(xx.node, "0", cas)).toMatchObject({ ok: true, y: "1" });
  }, 30_000);

  it("4: a chain after an equation is not checked on its own", async () => {
    expect((await checkStep("x=2", "x=x=x", cas)).status).toBe("uavklart");
    expect((await checkStep(null, "2+3=5=10/2", cas)).status).toBe("ok");
  }, 30_000);

  it("6: one step never has more than one CAS call in flight", async () => {
    let running = 0;
    let peak = 0;
    const counting = async (e: CasText) => {
      running++;
      peak = Math.max(peak, running);
      try {
        return await cas(e);
      } finally {
        running--;
      }
    };
    const chain = Array.from({ length: 10 }, (_, i) => `${i}+x-${i}`).join("=");
    expect((await checkStep(null, `f(x)=${chain}`, counting, { defs: definitions(["f(x)=x"]) })).status).toBe("ok");
    expect(peak).toBe(1);
  }, 30_000);
});

// Re-check findings: proof or uavklart, never ok on an incomplete proof.
describe.skipIf(!existsSync(giacPath()))("soundness, second round", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();

  it("1: solves for the variable left after the roles are expanded", async () => {
    const roles = parseRoles({ u: "x" }).roles;
    expect((await checkStep("u=0", "u=1", cas, { roles, names: new Set(["u"]) })).status).toBe("feil");
  }, 30_000);

  it("2: an exclusion list must be provably complete, and a constant restriction must hold", async () => {
    expect((await checkStep("sin(x)/sin(x)", "1", cas)).status).toBe("uavklart");
    const f0 = await checkStep(null, "f(0)=1", cas, { defs: definitions(["f(x)=x/x"]) });
    expect(f0.status).toBe("feil");
    expect(f0.detail).toMatch(/ikke definert/);
  }, 30_000);

  it("3: a derivative is only ok for functions whose derivative's domain the expression shows", async () => {
    expect((await checkStep(null, "f'(x)=0", cas, { defs: definitions(["f(x)=floor(x)"]) })).status).toBe("uavklart");
    expect((await checkStep(null, "f'(x)=sign(x)", cas, { defs: definitions(["f(x)=abs(x)"]) })).status).toBe("uavklart");
    expect((await checkStep(null, "f'(x)=1/(2*sqrt(x))", cas, { defs: definitions(["f(x)=sqrt(x)"]) })).status).toBe("ok");
  }, 30_000);

  it("6: an odd root of a negative number is real in the CAS too, as on the plot", async () => {
    const n = parseExpr("(-8)^(2/3)");
    if (!n.ok) throw new Error(n.message);
    const text = toCas(n.node);
    expect(text.ok && text.text).toContain("surd");
    const value = text.ok ? await cas(giac`evalf(${text.text},15)`) : null;
    expect(value?.ok && Number(value.output)).toBeCloseTo(4);
    expect(evaluate(n.node, {})).toBeCloseTo(4);
  }, 30_000);

  it("8: vectors are compared component by component", async () => {
    expect((await checkStep("[1,2]", "[1,2]", cas)).status).toBe("ok");
    expect((await checkStep("[1,2]", "[1,3]", cas)).status).toBe("feil");
    expect((await checkStep("[1,2]", "[1,2,0]", cas)).status).toBe("feil");
  }, 30_000);

  it("5: the answer guard reads equation sides and bounds precision", async () => {
    expect(await revealsAnswer(["Er $x=\\frac12$?"], "1/2", cas)).toMatch(/viser svaret/);
    await expect(revealsAnswer([`0,${"1".repeat(101)}`], "1/9", cas)).resolves.not.toThrow();
  }, 30_000);
});

describe("4: function expansion has a budget", () => {
  it("refuses definitions that blow up, quickly", () => {
    const start = Date.now();
    const defs = definitions(["f(x)=x*x*x*x*x*x*x*x", "g(x)=f(f(f(x)))", "h(x)=g(g(g(x)))", "k(x)=h(h(h(x)))", "m(x)=k(k(k(x)))", "n(x)=m(m(m(x)))"]);
    const m = parseExpr("n(x)+n(x)");
    if (!m.ok) throw new Error(m.message);
    const r = toCas(m.node, { defs });
    expect(r.ok).toBe(false);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe("5: the tex guard groups digits as KaTeX draws them", () => {
  it("reads 1{2} and 1 2 as 12, and a script as its own number", () => {
    expect(texProblem("1{2}", ["1", "2"])).toMatch(/tallet 12/);
    expect([...numbersInTex("x^{2}3")].sort()).toEqual([2, 3]);
    expect([...numbersInTex("2{,}5")]).toEqual([2.5]);
  });
});

// Follow-up round: graph scope in the checks, and ✓ on correct common R1 steps (never an unsound one).
describe.skipIf(!existsSync(giacPath()))("graph scope and common R1 steps", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();
  const n = (s: string, names: string[] = []) => {
    const p = parseExpr(s, { names: new Set(names) });
    if (!p.ok) throw new Error(p.message);
    return p.node;
  };

  it("3: checkHole takes the graph's parameters and functions", async () => {
    const params = new Map([["hh", 2]]);
    expect(await checkHole(n("hh*x/x", ["hh"]), 0, cas, { params })).toMatchObject({ ok: true, y: "2", value: 2 });
    const defs = definitions(["f(x)=x/x"]);
    expect(await checkHole(n("f(x)+hh", ["hh"]), 0, cas, { defs, params })).toMatchObject({ ok: true, y: "3" });
    expect(await checkHole(n("hh*x", ["hh"]), 0, cas, { params })).toMatchObject({ ok: false });
  }, 30_000);

  it("4a: a derivative line holds on the function's own domain", async () => {
    expect((await checkStep(null, "h'(x)=1/x", cas, { defs: definitions(["h(x)=ln(x)"]) })).status).toBe("ok");
    expect((await checkStep(null, "f'(x)=1/(2*x)", cas, { defs: definitions(["f(x)=sqrt(x)"]) })).status).toBe("feil");
  }, 30_000);

  it("4b: equal value on provably equal domains", async () => {
    expect((await checkStep("ln(x)+ln(2)", "ln(2*x)", cas)).status).toBe("ok");
    expect((await checkStep("ln(x^2)", "2*ln(x)", cas)).status).toBe("uavklart");
  }, 30_000);

  it("4c: ln or exp of both sides keeps the solutions, when ln's sides are provably positive", async () => {
    expect((await checkStep("e^(2*x)=5", "2*x=ln(5)", cas)).status).toBe("ok");
    expect((await checkStep("ln(x)=2", "x=e^2", cas)).status).toBe("ok");
    expect((await checkStep("x=-1", "ln(x)=ln(-1)", cas)).status).not.toBe("ok");
    expect((await checkStep("x^2=4", "ln(x^2)=ln(4)", cas)).status).not.toBe("ok");
  }, 30_000);
});

describe("2: declared parameters reach the CAS", () => {
  it("as their values, and only when declared", () => {
    const node = parseExpr("hh*x+1", { names: new Set(["hh"]) });
    if (!node.ok) throw new Error(node.message);
    expect(toCas(node.node).ok).toBe(false);
    const r = toCas(node.node, { params: new Map([["hh", -0.5]]) });
    expect(r.ok && r.text).toBe("((((-(5/10^1)))*x)+1)");
  });
});

// Soundness re-check (third round).
describe.skipIf(!existsSync(giacPath()))("soundness, third round", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());
  const cas = giacCas();
  const n = (s: string, names: string[] = []) => {
    const p = parseExpr(s, { names: new Set(names) });
    if (!p.ok) throw new Error(p.message);
    return p.node;
  };

  it("1: a power carries its domain: 0^0 and 0 to a negative power are undefined", async () => {
    expect((await checkStep("x=0", "exp(x)=x^0", cas)).status).not.toBe("ok");
    expect((await checkStep(null, "f'(0)=0", cas, { defs: definitions(["f(x)=x^0"]) })).status).not.toBe("ok");
    expect((await checkStep("x^pi", "x^pi", cas)).status).toBe("ok");
  }, 30_000);

  it("2: the board is real-only, so ln/exp of both sides can't hide a complex side", async () => {
    expect((await checkStep("2*pi*i*x=0", "exp(2*pi*i*x)=1", cas)).status).not.toBe("ok");
    expect((await checkStep("exp(2*pi*i*x)=1", "2*pi*i*x=0", cas)).status).not.toBe("ok");
  }, 30_000);

  it("3: a hole needs a finite real x and a finite real height", async () => {
    const params = new Map([["hh", 1]]);
    expect((await checkHole(n("(x-hh)/(x-hh)", ["hh"]), "1/(hh-hh)", cas, { params })).ok).toBe(false);
    expect((await checkHole(n("(x-hh)/(x-hh)", ["hh"]), "1", cas, { params })).ok).toBe(true);
  }, 30_000);

  it("4: parameters reach the CAS as the same number the plot uses", async () => {
    const params = new Map([["hh", 1.0000000000001]]);
    const curve = n("(x-hh)/(x-hh)", ["hh"]);
    expect((await checkHole(curve, 1, cas, { params })).ok).toBe(false);
    expect(evaluate(curve, { x: 1, hh: 1.0000000000001 })).toBe(1);
    expect(numberNode(1.0000000000001)).toEqual({ t: "num", text: "1.0000000000001" });
  }, 30_000);

  it("5: a missing argument is refused, not a crash", async () => {
    expect(parseExpr("sqrt()")).toMatchObject({ ok: false, message: expect.stringContaining("sqrt") });
    expect(parseExpr("nthroot(8)")).toMatchObject({ ok: false });
    expect(parseExpr("f()")).toMatchObject({ ok: false });
    await expect(checkStep("sqrt()=x", "1=exp(x)", cas)).resolves.toMatchObject({ status: "uavklart" });
  }, 30_000);
});
