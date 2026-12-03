import { describe, expect, it } from "vitest";
import { casToLatex, parseCas } from "@/lib/math/cas-latex";
import { evaluate, keyOf, parseExpr, parseLine, toCas, toGiac, type CasNode } from "./expr";

const node = (s: string) => {
  const p = parseExpr(s, { gap: true });
  if (!p.ok) throw new Error(p.message);
  return p.node;
};

describe("parsing board expressions", () => {
  it("reads Giac into a tree and writes it back with just the brackets it needs", () => {
    for (const s of ["2*x*e^x", "(x^2-4)/(x-2)", "f'(x)=2*x*e^x+x^2*e^x", "sqrt(x+1)*ln(x)", "-b/(2*a)", "x=2 or x=-2"]) {
      expect(toGiac(node(s))).toBe(s);
    }
  });

  it("refuses what the board doesn't allow, in Norwegian the tutor can act on", () => {
    const fail = (s: string, opts = {}) => {
      const p = parseExpr(s, opts);
      expect(p.ok, s).toBe(false);
      return p.ok ? "" : p.message;
    };
    expect(fail("solve(x^2=4,x)")).toContain("«solve» kan ikke stå i et uttrykk på tavla");
    expect(fail("a:=3")).toContain(":=");
    expect(fail("x;restart")).toContain(";");
    expect(fail("2*x+")).toContain("kan ikke leses");
    expect(fail("ab+1")).toContain("ukjent navn «ab»");
    expect(fail("x+2000000")).toContain("±10⁶");
    expect(fail("2*x+□")).toContain("luke");
    // R1 is real-only.
    expect(fail("2+3*i")).toContain("imaginære");
  });

  it("lets the tutor's role names stand as names and functions", () => {
    expect(parseExpr("ytre(indre(x))").ok).toBe(false);
    expect(parseExpr("ytre(indre(x))", { names: new Set(["ytre", "indre"]) }).ok).toBe(true);
  });

  it("reads a line that continues the one before it", () => {
    const p = parseLine("= 2*x*e^x");
    expect(p.ok && p.line.lead).toBe("=");
    expect(p.ok && toGiac(p.line.node)).toBe("2*x*e^x");
    const q = parseLine("≤ x+1");
    expect(q.ok && q.line.lead).toBe("<=");
  });

  it("reads a prime after brackets only for the board; casToLatex keeps refusing it", () => {
    expect(parseCas("(u*v)'")).toMatchObject({ t: "prime", n: 1 });
    expect(casToLatex("(u*v)'")).toBeNull();
  });
});

describe("the CAS boundary (toCas)", () => {
  const cas = (n: CasNode, env = {}) => {
    const r = toCas(n, env);
    return r.ok ? r.text : `refused: ${r.message}`;
  };

  it("brackets everything, makes decimals exact and writes a prime as diff", () => {
    expect(cas(node("0.25*x-1.5e-3"))).toBe("(((25/10^2)*x)-(15/10^4))");
    expect(cas(node("(x^2)'"))).toBe("diff((x^2),x)");
    expect(cas(node("-x^2"))).toBe("(-(x^2))");
  });

  it("writes the board's functions out and resolves role names to their expressions", () => {
    const defs = new Map([["f", node("x^2*e^x")]]);
    expect(cas(node("f'(x)"), { defs })).toBe("(diff(((x^2)*(e^x)),x))");
    expect(cas(node("f(2)"), { defs })).toBe("subst(((x^2)*(e^x)),x=2)");
    const roles = new Map([["u", node("x^2")], ["u'", node("2*x")]]);
    expect(cas(node("u'*v+u*v'"), { roles })).toBe("refused: v' er ikke definert");
    expect(cas(node("u'*v"), { roles })).toBe("(((2*x))*v)");
  });

  it("refuses every name that isn't a maths function, the board's own, or a plain variable", () => {
    const names = new Set(["factor", "ytre"]);
    const n = (s: string) => {
      const p = parseExpr(s, { names, gap: true });
      if (!p.ok) throw new Error(p.message);
      return p.node;
    };
    expect(cas(n("factor(x^2-1)"))).toMatch(/refused: funksjonen factor/);
    expect(cas(n("ytre(x)+factor"))).toMatch(/refused/);
    expect(cas(n("g(x)+1"))).toMatch(/refused: funksjonen g/);
    expect(cas(n("u'*v"))).toMatch(/refused: u'/);
    expect(cas(n("2*x+□"))).toMatch(/refused: .*luke/);
    expect(cas(n("sin(x)+sqrt(x)+alpha+x_1"))).toBe("(sin(x)+sqrt(x)+alpha+x_1)");
  });
});

describe("keys", () => {
  it("compare however a product or sum was grouped, and exp(a) as e^a", () => {
    expect(keyOf(node("2*(x*e^x)"))).toBe(keyOf(node("2*x*e^x")));
    expect(keyOf(node("exp(3*x)"))).toBe(keyOf(node("e^(3*x)")));
    expect(keyOf(node("a+(-b)"))).toBe(keyOf(node("a-b")));
    // Order is kept: a del quotes the line as written.
    expect(keyOf(node("v*u"))).not.toBe(keyOf(node("u*v")));
  });
});

describe("evaluate", () => {
  it("uses closed functions only", () => {
    expect(evaluate(node("x^2*e^x"), { x: 1 })).toBeCloseTo(Math.E);
    expect(evaluate(node("(x^2-4)/(x-2)"), { x: 2 })).toBeNaN();
    expect(evaluate(node("(-8)^(1/3)"), {})).toBeCloseTo(-2);
    // 10: an odd root of a negative number is real, as in a textbook: (-8)^(2/3) = 4, (-8)^(-1/3) = -1/2.
    expect(evaluate(node("(-8)^(2/3)"), {})).toBeCloseTo(4);
    expect(evaluate(node("(-8)^(-1/3)"), {})).toBeCloseTo(-0.5);
    expect(evaluate(node("(-8)^(1/2)"), {})).toBeNaN();
    expect(evaluate(node("f(x)+1"), { x: 3 }, { f: (v) => v * 2 })).toBe(7);
    expect(evaluate(node("g(x)"), { x: 3 })).toBeNaN();
  });
});
