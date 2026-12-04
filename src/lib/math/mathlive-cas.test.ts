import { convertLatexToAsciiMath } from "mathlive/ssr";
import { describe, expect, it } from "vitest";
import { parseExpr, toGiac } from "@/lib/board/expr";
import { gapExpression } from "@/lib/board/gap-input";
import { gapPreview } from "@/components/canvas/gap-preview";
import { mathliveToCas } from "./mathlive-cas";

/** What the board reads from CAS text, as the plain input reads it: the Giac a reading is compared by, or null. */
function reads(cas: string | null): string | null {
  if (cas === null) return null;
  const parsed = parseExpr(gapExpression(cas));
  return parsed.ok ? toGiac(parsed.node) : null;
}

/**
 * Typical R1 input as MathLive's field writes it (its LaTeX for what is typed or picked on its keyboard), and the
 * expression it must read back to: the same Giac the plain input gives for the same maths.
 */
const TABLE: [string, string, string][] = [
  ["power", "x^2", "x^2"],
  ["power with a group", "x^{10}", "x^10"],
  ["fraction", "\\frac{1}{2}", "1/2"],
  ["fraction of digits, as MathLive's keyboard writes it", "\\frac12\\cdot e^{x}", "1/2*e^x"],
  ["fraction of sums", "\\frac{x+1}{x-1}", "(x+1)/(x-1)"],
  ["fraction times x", "\\frac{3}{4}x", "3/4*x"],
  ["square root", "\\sqrt{x}", "sqrt(x)"],
  ["nth root", "\\sqrt[3]{x}", "nthroot(x,3)"],
  ["e to the x", "e^{x}", "e^x"],
  ["e to a product", "e^{2x}", "e^(2*x)"],
  ["exponential e", "\\exponentialE^{x}", "e^x"],
  ["upright e", "\\mathrm{e}^{x}", "e^x"],
  ["product rule result", "2xe^{x}+x^2e^{x}", "2*x*e^x+x^2*e^x"],
  ["factored", "e^{x}\\left(2x+x^2\\right)", "e^x*(2*x+x^2)"],
  ["x times a bracket", "x\\left(x+1\\right)", "x*(x+1)"],
  ["two brackets", "(x+1)(x-1)", "(x+1)*(x-1)"],
  ["ln with bracket", "\\ln\\left(x\\right)", "ln(x)"],
  ["ln without bracket", "\\ln x", "ln(x)"],
  ["ln of 5 over 2", "\\frac{\\ln(5)}{2}", "ln(5)/2"],
  ["log", "\\log(x)", "log(x)"],
  ["sine", "\\sin(x)", "sin(x)"],
  ["cosine of 2x", "\\cos\\left(2x\\right)", "cos(2*x)"],
  ["tangent without bracket", "\\tan x", "tan(x)"],
  ["2 sin", "2\\sin(x)", "2*sin(x)"],
  ["sine squared", "\\sin(x)^2", "sin(x)^2"],
  ["cdot", "2\\cdot x", "2*x"],
  ["times", "3\\times4", "3*4"],
  ["decimal comma", "0{,}5", "0.5"],
  ["decimal point", "1.25x", "1.25*x"],
  ["negative power", "x^{-1}", "x^(-1)"],
  ["power of e squared", "e^{x^2}", "e^(x^2)"],
  ["pi", "2\\pi", "2*pi"],
  ["absolute value", "\\left|x-1\\right|", "abs(x-1)"],
  ["bars", "2|x|", "2*abs(x)"],
  ["minus", "-3x^2+2", "-3*x^2+2"],
  ["derivative", "f^{\\prime}(x)", "f'(x)"],
  ["derivative with '", "f'(x)", "f'(x)"],
  ["equation", "f^{\\prime}(x)=2xe^{x}", "f'(x)=2*x*e^x"],
  ["index", "x_1+x_2", "x_1+x_2"],
  ["limit", "\\lim_{x\\to2}\\frac{x^2-4}{x-2}", "limit((x^2-4)/(x-2),x,2)"],
  ["limit at infinity", "\\lim_{x\\to\\infty}\\frac{1}{x}", "limit(1/x,x,inf)"],
  // A fraction is one value, also under a power; a function without a bracket takes the factors written after it.
  ["fraction squared", "\\frac{2}{3}^{2}", "(2/3)^2"],
  ["fraction of x squared", "\\frac{x}{2}^{2}", "(x/2)^2"],
  ["cosine of 2x without bracket", "\\cos 2x", "cos(2*x)"],
  ["ln of 2x without bracket", "\\ln 2x", "ln(2*x)"],
  ["sine squared before x", "\\sin^2 x", "sin(x)^2"],
  ["sine squared before a bracket", "\\sin^{2}\\left(x\\right)", "sin(x)^2"],
  ["ln of x squared", "\\ln x^2", "ln(x^2)"],
  ["ln of an absolute value", "\\ln\\left|x\\right|", "ln(abs(x))"],
  ["sine times cosine", "\\sin x\\cos x", "sin(x)*cos(x)"],
  ["sine plus one", "\\sin x+1", "sin(x)+1"],
  ["two to minus one", "2^{-1}", "2^(-1)"],
  ["half x", "\\frac{1}{2}x", "(1/2)*x"],
  ["minus x squared", "-x^2", "-x^2"],
  ["minus x, squared", "(-x)^2", "(-x)^2"],
  ["absolute value of a power", "\\left|x^2-1\\right|", "abs(x^2-1)"],
  ["factorial", "3!", "3!"],
  ["factorial of n", "n!+1", "n!+1"],
  ["a power, then its factorial", "2^{3}!", "(2^3)!"],
  ["a power, then its factorial, of x", "x^2!", "(x^2)!"],
  ["a limit in an equation", "\\lim_{x\\to2}f(x)=4", "limit(f(x),x,2)=4"],
  ["a limit less than a number", "\\lim_{x\\to\\infty}\\frac{1}{x}<1", "limit(1/x,x,inf)<1"],
  ["a power times a half", "2^3\\frac{1}{2}", "2^3*(1/2)"],
];

describe("the chat's maths mode as CAS syntax", () => {
  it.each(TABLE)("reads %s back to the same expression", (_, latex, giac) => {
    expect(reads(mathliveToCas(latex))).toBe(reads(giac));
    expect(reads(giac)).not.toBeNull();
  });

  it.each(TABLE)("shows %s as MathLive showed it", (_, latex, giac) => {
    const sent = mathliveToCas(latex);
    expect(sent && gapPreview(sent)).toBe(gapPreview(giac));
  });

  it("is nothing for notation that can be read two ways", () => {
    // sin⁻¹ x: the inverse or 1/sin x.
    expect(mathliveToCas("\\sin^{-1}x")).toBeNull();
    // sin x(x+1): is the bracket part of the argument?
    expect(mathliveToCas("\\sin x\\left(x+1\\right)")).toBeNull();
    // 2½: a mixed number or 2 · ½.
    expect(mathliveToCas("2\\frac{1}{2}")).toBeNull();
    // A function with nothing to take.
    expect(mathliveToCas("\\ln")).toBeNull();
    expect(mathliveToCas("\\sin+1")).toBeNull();
  });

  it("is nothing for what isn't maths: text, an empty box, a command it doesn't know", () => {
    expect(mathliveToCas("\\text{vet ikke}")).toBeNull();
    expect(mathliveToCas("\\frac{\\placeholder{}}{2}")).toBeNull();
    expect(mathliveToCas("\\overrightarrow{AB}")).toBeNull();
    expect(mathliveToCas("")).toBeNull();
    expect(mathliveToCas("\\frac{1}{2")).toBeNull();
  });

  it("reads back better than MathLive's own ASCII-math output, which is why LaTeX is read", () => {
    const ascii = TABLE.filter(([, latex, giac]) => reads(convertLatexToAsciiMath(latex)) === reads(giac));
    const ours = TABLE.filter(([, latex, giac]) => reads(mathliveToCas(latex)) === reads(giac));
    expect(ours).toHaveLength(TABLE.length);
    // ASCII-math writes f^′(x), ln x, root(3)(x), lim _(x->2) and |x|, which the board doesn't read.
    expect(ascii.length).toBeLessThan(TABLE.length - 5);
  });
});
