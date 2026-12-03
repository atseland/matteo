import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardCssVariables, chroma, hue, type Theme } from "@/lib/board/palette";
import { ROLE_SLOTS } from "@/lib/board/roles";
import { SIDE_BY_SIDE } from "./TavlaLayout";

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

describe("the caption's cue that it goes on", () => {
  it("is drawn on a layer of its own, never as a mask on the caption, so its focus ring shows whole", () => {
    expect(css).not.toMatch(/\.tavla2-teksting[^{]*\{[^}]*mask-image/);
    expect(css).toMatch(/\.tavla2-mer\s*\{[^}]*pointer-events:\s*none/);
  });
});

describe("the pointing bar's dock", () => {
  it("stands below the board and never over it, with room made for it while something is pointed at", () => {
    expect(css).toMatch(/\.tavla2-dokk \{[^}]*flex: none;/);
    expect(css).toMatch(/\.tavla2-tavle:has\(\.peking-linje\[data-open\]\) \{[^}]*max-height:/);
    // Folded, the dock keeps only the board's own controls («Neste», the answer buttons).
    expect(css).toContain(".tavla2[data-folded] .tavla2-dokk > :not(.tavla2-styring) { display: none; }");
  });
});

describe("the board's controls («Neste», the answer buttons)", () => {
  it("stand in the dock, under what scrolls, so they never lie over a line of the board", () => {
    expect(css).not.toMatch(/\.tavla2-styring \{[^}]*position: sticky/);
  });

  it("stay in view on a phone while the board waits for them: the canvas folds away, the controls don't", () => {
    expect(css).toContain(".tavla2[data-folded] .tavla2-dokk:not(:has(.tavla2-styring)) { display: none; }");
    expect(css).toContain(".tavla2[data-folded] .tavla2-scene { display: none; }");
  });
});

describe("the phone's captions", () => {
  it("are about three lines, scrolling when longer", () => {
    expect(css).toMatch(/\.tavla2-teksting \{[^}]*max-height: 5\.25rem;[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.tavla2-teksting \.prose \{[^}]*line-height: 1\.5rem;/);
  });

  it("have 44 px controls", () => {
    for (const control of [".tavla2-logg-knapp", ".tavla2-kilder"]) {
      expect(css, control).toMatch(new RegExp(`\\${control} \\{[^}]*min-height: 44px;`));
    }
  });

  it("break at the same width as the layout asks for", () => {
    expect(css).toContain(`@media ${SIDE_BY_SIDE}`);
  });
});
