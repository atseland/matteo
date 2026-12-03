import katex from "katex";
import { describe, expect, it } from "vitest";
import { bookFractions, katexOptions, renderMath } from "./katex";

/** KaTeX's HTML without its MathML, which names the source and so differs between \frac and \dfrac. */
const html = (markup: string) => markup.replace(/<math[\s\S]*<\/math>/, "");
const plain = (latex: string, displayMode = false) => html(katex.renderToString(latex, { throwOnError: false, displayMode }));

describe("the shared KaTeX configuration", () => {
  it("draws \\frac and \\tfrac as \\dfrac in running text and display", () => {
    expect(html(renderMath("\\frac{1}{2}"))).toBe(plain("\\dfrac{1}{2}"));
    expect(html(renderMath("\\tfrac{a}{b}"))).toBe(plain("\\dfrac{a}{b}"));
    expect(html(renderMath("\\frac12"))).toBe(plain("\\dfrac12"));
    expect(html(renderMath("\\frac{x}{2}", { displayMode: true }))).toBe(plain("\\dfrac{x}{2}", true));
    // A fraction inside a fraction is full size too.
    expect(html(renderMath("\\frac{\\frac{1}{2}}{3}"))).toBe(plain("\\dfrac{\\dfrac{1}{2}}{3}"));
  });

  it("keeps a fraction in an exponent or index small", () => {
    expect(html(renderMath("e^{\\frac{x}{2}}"))).toBe(plain("e^{\\frac{x}{2}}"));
    expect(html(renderMath("\\sum_{k=\\frac{1}{2}}^{n} k"))).toBe(plain("\\sum_{k=\\frac{1}{2}}^{n} k"));
  });

  it("draws deeply nested fractions, each argument written once", () => {
    const nested = (depth: number): string => (depth ? `\\frac{1}{1+${nested(depth - 1)}}` : "x");
    for (const latex of [nested(6), nested(12), `e^{${nested(8)}}`, `\\sqrt{${nested(8)}}`]) {
      expect(() => renderMath(latex, { throwOnError: true })).not.toThrow();
    }
    expect(bookFractions(nested(12)).match(/frac/g)).toHaveLength(12);
  });

  it("knows where text is set small", () => {
    const rows: [string, string][] = [
      ["\\frac{x^{\\frac12}}{2}", "\\dfrac{x^{\\frac12}}{2}"],
      ["a_ {n+\\tfrac{1}{2}} + \\tfrac12", "a_ {n+\\frac{1}{2}} + \\dfrac12"],
      ["e^{(\\frac{1}{2}) x} \\frac12", "e^{(\\frac{1}{2}) x} \\dfrac12"],
      ["\\sqrt[\\frac12]{\\frac12}", "\\sqrt[\\frac12]{\\dfrac12}"],
      ["\\left[\\frac12\\right]_0^1", "\\left[\\dfrac12\\right]_0^1"],
      ["\\overset{\\frac12}{=} x^2 \\frac12", "\\overset{\\frac12}{=} x^2 \\dfrac12"],
      ["\\{ \\frac12 \\} \\\\ \\fracture \\cfrac12", "\\{ \\dfrac12 \\} \\\\ \\fracture \\cfrac12"],
    ];
    for (const [latex, expected] of rows) expect(bookFractions(latex), latex).toBe(expected);
  });

  it("gives every render its own macros, so \\gdef can't leak into the next formula", () => {
    renderMath("\\gdef\\leak{42}\\leak");
    expect(renderMath("\\leak")).toContain("#cc0000");
    expect(renderMath("\\leak")).not.toContain("42");
    expect(katexOptions().macros).not.toHaveProperty("\\leak");
  });

  it("never throws and trusts nothing unless asked", () => {
    expect(() => renderMath("\\frac{1}{")).not.toThrow();
    expect(renderMath("\\href{https://example.com}{x}")).not.toContain("<a ");
    const macros = { "\\R": "\\mathbb{R}" };
    const options = katexOptions({ displayMode: true, macros });
    expect(options).toMatchObject({ throwOnError: false, trust: false, displayMode: true });
    expect(options.macros).toHaveProperty("\\R");
    expect(options.macros).not.toBe(macros);
  });
});
