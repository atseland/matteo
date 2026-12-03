import katex from "katex";
import { describe, expect, it } from "vitest";
import { katexMacros, katexOptions, renderMath } from "./katex";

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

  it("gives every render its own macros, so \\gdef can't leak into the next formula", () => {
    renderMath("\\gdef\\leak{42}\\leak");
    expect(renderMath("\\leak")).toContain("#cc0000");
    expect(renderMath("\\leak")).not.toContain("42");
    expect(katexMacros()).not.toHaveProperty("\\leak");
  });

  it("never throws and trusts nothing unless asked", () => {
    expect(() => renderMath("\\frac{1}{")).not.toThrow();
    expect(renderMath("\\href{https://example.com}{x}")).not.toContain("<a ");
    const options = katexOptions({ displayMode: true, macros: { "\\R": "\\mathbb{R}" } });
    expect(options).toMatchObject({ throwOnError: false, trust: false, displayMode: true });
    expect(options.macros).toHaveProperty("\\frac");
    expect(options.macros).toHaveProperty("\\R");
  });
});
