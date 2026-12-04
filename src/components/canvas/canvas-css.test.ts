import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardCssVariables, chroma, hue, ROLE_STYLES, type Theme } from "@/lib/board/palette";
import { ROLE_SLOTS } from "@/lib/board/roles";

const css = readFileSync(path.join(import.meta.dirname, "canvas.css"), "utf8");

/** The declarations of every rule whose selector is exactly `selector`. */
function declarations(selector: string): Record<string, string>[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`, "g"))].map((m) =>
    Object.fromEntries([...m[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()])),
  );
}

describe("the canvas's styles", () => {
  const themes: [Theme, string][] = [
    ["light", ".lerret"],
    ["dark", ':root[data-theme="dark"] .lerret'],
    ["dark", ':root:not([data-theme="light"], [data-theme="dark"], [data-theme="contrast"]) .lerret'],
  ];

  it.each(themes)("has the palette's tested colours in the %s theme", (theme, selector) => {
    const rules = declarations(selector);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules[0]).toMatchObject(boardCssVariables(theme));
  });

  it("colours every role slot from data-r, and draws a sign for those that need one", () => {
    for (const slot of ROLE_SLOTS) {
      expect(css, slot).toContain(`.lerret [data-r="${slot}"]`);
      const style = ROLE_STYLES[slot];
      if (style.lines.length && slot !== "hjelp") expect(css, slot).toMatch(new RegExp(`lerret-rolletegn:is\\([^)]*\\[data-slot="${slot}"\\]`));
    }
  });

  it("never breaks a line at its «=»: the right side keeps to one row and scrolls when it must, the ✓ goes after it or under it", () => {
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf("}", at));
    };
    expect(rule(".lerret-hoyre")).toMatch(/white-space: nowrap;/);
    expect(rule(".lerret-rad")).toMatch(/flex-wrap: wrap;/);
  });

  it("draws code's box where something is missing as the gap's box: one rule for both, no size of its own", () => {
    const shared = css.match(/([^{}]*)\{[^}]*border: 2px dashed var\(--fokus\);[^}]*\}/g)?.find((r) => r.includes('[data-gap] .katex-html [data-r="luke"]'));
    expect(shared).toBeDefined();
    expect(shared).toContain('.lerret-linje[data-mangler] .katex-html [data-r="luke"]');
    for (const rule of css.matchAll(/([^{}]*\[data-mangler\][^{}]*)\{([^}]*)\}/g)) {
      if (rule[0] === shared) continue;
      expect(rule[2], rule[1].trim()).not.toMatch(/\b(width|height|vertical-align|border):/);
    }
  });

  it("shows what was missing in a filled box, in the focus colour (smoke 2)", () => {
    expect(css).toMatch(/\.lerret-linje\[data-mangler-fylt\] \.katex-html \[data-r="luke"\] > \* \{ visibility: visible; \}/);
    const at = css.indexOf('.lerret-linje[data-mangler-fylt] .katex-html [data-r="luke"] {');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf("}", at))).toMatch(/color: var\(--fokus\)/);
  });

  it("puts a ✓ under its line's right end when it doesn't fit after it (smoke 2)", () => {
    const at = css.indexOf(".lerret-rad[data-sjekk-under] {");
    expect(at).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf("}", at));
    expect(rule).toMatch(/grid-template-columns: minmax\(0, max-content\);/);
    expect(css).toMatch(/\.lerret-rad\[data-sjekk-under\] > \.lerret-sjekk \{[^}]*justify-self: end;/);
  });

  it("never lets a ✓ under its line overlap it: the formula in the first row, the ✓ in a row of its own (smoke 3)", () => {
    const of = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf("}", at));
    };
    // .lerret-sjekk alone sits in row 1 of the line's grid; in the row's own grid it must not.
    expect(of(".lerret-rad[data-sjekk-under] > .lerret-hoyre")).toMatch(/grid-area: 1 \/ 1;/);
    expect(of(".lerret-rad[data-sjekk-under] > .lerret-sjekk")).toMatch(/grid-area: 2 \/ 1;/);
  });

  it("writes no red", () => {
    expect(css).not.toContain("--error");
    for (const [colour] of css.matchAll(/#[0-9a-f]{6}\b/gi)) {
      const red = chroma(colour) > 30 && (hue(colour) < 45 || hue(colour) > 350);
      expect(red, colour).toBe(false);
    }
  });

  it("animates only when motion is welcome, and never hides a mark otherwise", () => {
    const start = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(start).toBeGreaterThan(0);
    const end = css.indexOf("@keyframes");
    for (const m of css.matchAll(/\banimation:|stroke-dashoffset|opacity: 0\b/g)) {
      if (m.index > end) continue;
      expect(m.index > start, css.slice(m.index - 80, m.index + 20)).toBe(true);
    }
    // Each animated rule is switched off by the student's own setting too.
    for (const rule of css.slice(start, end).matchAll(/\n\s{2}(\S[^\n{]*)\{/g)) expect(rule[1]).toContain(':root:not([data-motion="reduce"])');
  });

  it("gives the gap's input 16 px text and a 44 px target", () => {
    const input = css.slice(css.indexOf(".lerret-luke-felt {"));
    const rule = input.slice(0, input.indexOf("}"));
    expect(rule).toContain("font-size: max(16px, 1rem)");
    expect(rule).toContain("min-height: 44px");
  });
});
