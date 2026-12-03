import katex from "katex";
import { describe, expect, it } from "vitest";
import { casToLatex } from "./cas-latex";

/** Spaces in LaTeX math are only for the reader of the source: compare without them. */
const tight = (latex: string | null) => latex?.replace(/\s+/g, "") ?? null;
const cases = (rows: [string, string][]) => {
  for (const [cas, latex] of rows) expect(tight(casToLatex(cas)), cas).toBe(tight(latex));
};

describe("casToLatex", () => {
  it("prints sums, products and signs as in a book", () => {
    cases([
      ["x+1", "x+1"],
      ["x - 2", "x-2"],
      ["2*x", "2x"],
      ["-3*x^3+sqrt(x)", "-3x^{3}+\\sqrt{x}"],
      ["x^2-5*x+6", "x^{2}-5x+6"],
      ["a+-b", "a-b"],
      ["a-(-b)", "a-(-b)"],
      ["a-(b+c)", "a-(b+c)"],
      ["a-b*c", "a-bc"],
      ["-x^2", "-x^{2}"],
      ["-(x+1)^2", "-(x+1)^{2}"],
      ["--x", "-(-x)"],
      ["+x", "x"],
      ["(x+1)*(x-1)", "(x+1)(x-1)"],
      ["x*(x+1)", "x(x+1)"],
      ["(x+1)*x", "(x+1)x"],
      ["2*(-3)", "2\\cdot(-3)"],
      ["x*2", "x\\cdot2"],
      ["2*3", "2\\cdot3"],
      ["2*3^x", "2\\cdot3^{x}"],
      ["x*y", "xy"],
      ["pi*r^2", "\\pi r^{2}"],
      ["2*pi", "2\\pi"],
      ["2*x*exp(-x)", "2xe^{-x}"],
      ["x*ln(x)", "x\\ln(x)"],
      ["ln(x)*x", "\\ln(x)\\cdot x"],
      ["sin(x)*cos(x)", "\\sin(x)\\cos(x)"],
      ["sqrt(2)*x", "\\sqrt{2}\\cdot x"],
      ["((x))", "x"],
    ]);
  });

  it("reads products written without a star, as students do", () => {
    cases([
      ["2x", "2x"],
      ["2x^2", "2x^{2}"],
      ["2(x+1)", "2(x+1)"],
      ["(x+1)(x-1)", "(x+1)(x-1)"],
      ["3 x y", "3xy"],
    ]);
  });

  it("prints division as fractions, with the sign in front", () => {
    cases([
      ["(x^2-4)/(x-2)", "\\frac{x^{2}-4}{x-2}"],
      ["1/2*x", "\\frac{1}{2}x"],
      ["x/(2*a)", "\\frac{x}{2a}"],
      ["-b/(2*a)", "-\\frac{b}{2a}"],
      ["-1/2*x", "-\\frac{1}{2}x"],
      ["x*(-b/2)", "x\\cdot\\left(-\\frac{b}{2}\\right)"],
      ["2*x/3", "\\frac{2x}{3}"],
      ["a/b/c", "\\frac{\\frac{a}{b}}{c}"],
      ["1/(1+e^(-x))", "\\frac{1}{1+e^{-x}}"],
      ["x*(1/2)", "x\\cdot\\frac{1}{2}"],
      ["2*(1/3)", "2\\cdot\\frac{1}{3}"],
    ]);
  });

  it("prints powers with braces and brackets where they are needed", () => {
    cases([
      ["x^2", "x^{2}"],
      ["x**2", "x^{2}"],
      ["x^23", "x^{23}"],
      ["e^(2*x)", "e^{2x}"],
      ["2^-x", "2^{-x}"],
      ["x^2^3", "x^{2^{3}}"],
      ["(-2)^x", "(-2)^{x}"],
      ["(x^2)^3", "(x^{2})^{3}"],
      ["(1/2)^x", "\\left(\\frac{1}{2}\\right)^{x}"],
      ["1.5^x", "(1{,}5)^{x}"],
      ["x^(1/2)", "x^{\\frac{1}{2}}"],
      ["sin(x)^2+cos(x)^2", "\\sin^{2}(x)+\\cos^{2}(x)"],
      ["ln(x)^2", "(\\ln(x))^{2}"],
      ["abs(x)^2", "|x|^{2}"],
    ]);
  });

  it("prints numbers with a decimal comma", () => {
    cases([
      ["3.5*x", "3{,}5x"],
      [".5", "0{,}5"],
      ["2.", "2"],
      ["1.5e-05", "1{,}5\\cdot10^{-5}"],
      ["1e6", "10^{6}"],
      ["-0.25", "-0{,}25"],
    ]);
  });

  it("prints functions with their book names", () => {
    cases([
      ["sqrt(x+1)", "\\sqrt{x+1}"],
      ["exp(x)", "e^{x}"],
      ["exp(x^2/2)", "e^{\\frac{x^{2}}{2}}"],
      ["ln(x)", "\\ln(x)"],
      ["log(x)", "\\ln(x)"],
      ["log10(x)", "\\lg(x)"],
      ["lg(100)", "\\lg(100)"],
      ["logb(8,2)", "\\log_{2}(8)"],
      ["sin(2*x)", "\\sin(2x)"],
      ["cos(x)+tan(x)", "\\cos(x)+\\tan(x)"],
      ["atan(x)", "\\arctan(x)"],
      ["abs(x-1)", "|x-1|"],
      ["|x|", "|x|"],
      ["abs(1/x)", "\\left|\\frac{1}{x}\\right|"],
      ["nthroot(x,3)", "\\sqrt[3]{x}"],
      ["surd(8,3)", "\\sqrt[3]{8}"],
      ["floor(x)", "\\left\\lfloor x\\right\\rfloor"],
      ["n!", "n!"],
      ["(n+1)!", "(n+1)!"],
      ["f(x)", "f(x)"],
      ["f'(x)", "f'(x)"],
      ["g''(2)", "g''(2)"],
      ["max(a,b)", "\\max(a, b)"],
      ["simplify(x^2)", "\\operatorname{simplify}(x^{2})"],
      ["pi", "\\pi"],
      ["e", "e"],
      ["infinity", "\\infty"],
      ["inf", "\\infty"],
      ["-infinity", "-\\infty"],
      ["theta", "\\theta"],
      ["x_0+x1", "x_{0}+x_{1}"],
      ["speed", "\\mathit{speed}"],
      ["2π", "2\\pi"],
      ["√(2)", "\\sqrt{2}"],
      ["3·x − 1", "3x-1"],
    ]);
  });

  it("prints derivatives, integrals, limits and sums", () => {
    cases([
      ["diff(x^2,x)", "(x^{2})'"],
      ["diff(x^4,x,2)", "(x^{4})''"],
      ["diff(x^4,x,3)", "(x^{4})'''"],
      ["diff(x^4,x,4)", "\\frac{d^{4}}{dx^{4}}(x^{4})"],
      ["diff(sin(x),x)", "(\\sin(x))'"],
      ["diff(x^2)", "(x^{2})'"],
      ["diff(f(x),x)", "f'(x)"],
      ["diff(f(x),x,2)", "f''(x)"],
      ["diff(t^3,t)", "\\frac{d}{dt}(t^{3})"],
      ["diff(t^3,t,2)", "\\frac{d^{2}}{dt^{2}}(t^{3})"],
      ["int(x^2,x)", "\\int x^{2}\\,dx"],
      ["int(x^2,x,0,1)", "\\int_{0}^{1}x^{2}\\,dx"],
      ["int(x+1,x)", "\\int(x+1)\\,dx"],
      ["integrate(exp(t),t,0,inf)", "\\int_{0}^{\\infty}e^{t}\\,dt"],
      ["limit(sin(x)/x,x,0)", "\\lim_{x\\to0}\\frac{\\sin(x)}{x}"],
      ["limit((x^2-4)/(x-2),x,2)", "\\lim_{x\\to2}\\frac{x^{2}-4}{x-2}"],
      ["limit(1/x,x,0,1)", "\\lim_{x\\to0^{+}}\\frac{1}{x}"],
      ["limit(1/x,x,0,-1)", "\\lim_{x\\to0^{-}}\\frac{1}{x}"],
      ["limit(1/x,x=inf)", "\\lim_{x\\to\\infty}\\frac{1}{x}"],
      ["limit(x+1,x,2)", "\\lim_{x\\to2}(x+1)"],
      ["sum(k^2,k,1,n)", "\\sum_{k=1}^{n}k^{2}"],
      ["sum(1/k^2,k=1..inf)", "\\sum_{k=1}^{\\infty}\\frac{1}{k^{2}}"],
      ["product(k,k,1,n)", "\\prod_{k=1}^{n}k"],
    ]);
  });

  it("prints equations, inequalities and conditions", () => {
    cases([
      ["diff(x^2,x) = 2*x", "(x^{2})'=2x"],
      ["x^2-5*x+6=(x-2)*(x-3)", "x^{2}-5x+6=(x-2)(x-3)"],
      ["x==2", "x=2"],
      ["x!=2", "x\\neq2"],
      ["x<>2", "x\\neq2"],
      ["x<=2", "x\\le2"],
      ["x>=-1", "x\\ge-1"],
      ["0<x<2", "0<x<2"],
      ["x>0 and x<2", "x>0\\text{ og }x<2"],
      ["x<0 or x>2", "x<0\\text{ eller }x>2"],
      ["x>0 && x<2", "x>0\\text{ og }x<2"],
      ["f(x):=x^2", "f(x)=x^{2}"],
      ["x ≤ 2", "x\\le2"],
    ]);
  });

  it("prints a piecewise function as cases", () => {
    cases([
      ["piecewise(x<1, x+1, x-1)", "\\begin{cases}x+1,&x<1\\\\x-1,&\\text{ellers}\\end{cases}"],
      ["piecewise(x<0, -x, x>=0, x^2)", "\\begin{cases}-x,&x<0\\\\x^{2},&x\\ge0\\end{cases}"],
    ]);
  });

  it("prints lists and vectors", () => {
    cases([
      ["[1,2,-3]", "\\left[1, 2, -3\\right]"],
      ["dot([1,2],[3,4])", "\\left[1, 2\\right]\\cdot\\left[3, 4\\right]"],
      ["norm([3,4])", "|\\left[3, 4\\right]|"],
    ]);
  });

  it("gives null for what it doesn't understand, and never throws", () => {
    for (const bad of ["", "   ", "x +", "2 3", "foo#", "(x+1", "x+1)", "sqrt()", "sqrt(1,2)", "diff(x^2,x,n)", "limit(x,x)", "limit(1/x,x,0,2)", "int(x)", "x^", "\"text\"", "a;b", "x".repeat(700)]) {
      expect(() => casToLatex(bad), bad).not.toThrow();
      expect(casToLatex(bad), bad).toBeNull();
    }
    // Deeply nested input is refused, not a stack overflow.
    expect(casToLatex(`${"(".repeat(200)}x${")".repeat(200)}`)).toBeNull();
  });

  it("writes only LaTeX that KaTeX draws without an error", () => {
    const all = [
      "(x^2-4)/(x-2)", "-3*x^3+sqrt(x)", "diff(x^4,x,2)", "int(x^2,x,0,1)", "limit(1/x,x,0,1)", "sum(1/k^2,k=1..inf)",
      "x>0 and x<2", "abs(1/x)", "floor(x)", "piecewise(x<1, x+1, x-1)", "logb(8,2)", "speed*t", "simplify(x^2)", "1.5e-05", "f'(x)", "x_0", "[1,2]",
    ];
    for (const cas of all) {
      const latex = casToLatex(cas);
      expect(latex, cas).not.toBeNull();
      expect(() => katex.renderToString(latex!, { throwOnError: true, strict: "ignore" }), cas).not.toThrow();
    }
  });
});
