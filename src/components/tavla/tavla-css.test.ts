import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardCssVariables, chroma, hue, type Theme } from "@/lib/board/palette";
import { ROLE_SLOTS } from "@/lib/board/roles";

const css = readFileSync(path.join(import.meta.dirname, "tavla.css"), "utf8");

function declarations(selector: string): Record<string, string>[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`, "g"))].map((m) =>
    Object.fromEntries([...m[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()])),
  );
}

describe("the role colours in the chat", () => {
  const themes: [Theme, string][] = [
    ["light", ".rollefarger"],
    ["dark", ':root[data-theme="dark"] .rollefarger'],
    ["dark", ':root:not([data-theme="light"], [data-theme="dark"], [data-theme="contrast"]) .rollefarger'],
  ];

  it.each(themes)("are the board's tested colours in the %s theme", (theme, selector) => {
    expect(declarations(selector)[0]).toMatchObject(boardCssVariables(theme));
  });

  it("colour every role slot but the operation's frame", () => {
    for (const slot of ROLE_SLOTS) if (slot !== "operasjon") expect(css, slot).toContain(`.rollefarger [data-r="${slot}"]`);
  });

  it("write no red", () => {
    for (const [colour] of css.matchAll(/#[0-9a-f]{6}\b/gi)) {
      expect(chroma(colour) > 30 && (hue(colour) < 45 || hue(colour) > 350), colour).toBe(false);
    }
  });
});

describe("the pointing bar's dock", () => {
  it("stands below the board and never over it, with room made for it while something is pointed at", () => {
    expect(css).toMatch(/\.tavla2-dokk \{[^}]*flex: none;/);
    expect(css).toMatch(/\.tavla2-tavle:has\(\.peking-linje\[data-open\]\) \{[^}]*max-height:/);
    expect(css).toContain(".tavla2[data-folded] .tavla2-dokk { display: none; }");
  });
});

describe("«Neste» on a folded board", () => {
  it("stays in view on a phone while the board waits for it: the canvas folds away, the controls don't", () => {
    expect(css).toContain(".tavla2[data-folded] .tavla2-innhold:has(.tavla2-neste) { display: block; }");
    expect(css).toContain(".tavla2[data-folded] .tavla2-scene { display: none; }");
  });
});
