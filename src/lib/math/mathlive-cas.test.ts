import { convertLatexToAsciiMath } from "mathlive/ssr";
import { describe, expect, it } from "vitest";
import { parseExpr, toGiac } from "@/lib/board/expr";
import { gapExpression } from "@/lib/board/gap-input";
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
];

describe("the chat's maths mode as CAS syntax", () => {
  it.each(TABLE)("reads %s back to the same expression", (_, latex, giac) => {
    expect(reads(mathliveToCas(latex))).toBe(reads(giac));
    expect(reads(giac)).not.toBeNull();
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
