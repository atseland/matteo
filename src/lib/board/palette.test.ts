import { describe, expect, it } from "vitest";
import { ROLE_SLOTS } from "./roles";
import { PALETTES, ROLE_STYLES, boardCssVariables, chroma, contrast, difference, hue, minDifference, type Vision } from "./palette";

const VISIONS: Vision[] = ["normal", "protan", "deutan"];
const worst = (a: string, b: string) => Math.min(...VISIONS.map((v) => difference(a, b, v)));

describe("role colours", () => {
  for (const [theme, p] of Object.entries(PALETTES)) {
    const surfaces = Object.values(p.surfaces);

    it(`${theme}: role text, focus and helper text have 4.5:1 on every board surface, the marker band included`, () => {
      for (const bg of surfaces) {
        for (const c of [...p.roles, p.fokus, p.hjelp]) expect(contrast(c, bg), `${c} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        // The focus ring and arrows are graphics: 3:1 (implied by the above, kept explicit).
        expect(contrast(p.fokus, bg)).toBeGreaterThanOrEqual(3);
      }
    });

    it(`${theme}: role 1, role 2 and focus stay apart with normal vision, protanopia and deuteranopia`, () => {
      const d = minDifference([p.roles[0], p.roles[1], p.fokus]);
      for (const v of VISIONS) expect(d[v], v).toBeGreaterThanOrEqual(18);
    });

    it(`${theme}: roles 3 and 4 (which also carry a sign) stay apart from focus and from each other`, () => {
      for (const r of [p.roles[2], p.roles[3]]) expect(worst(r, p.fokus), r).toBeGreaterThanOrEqual(15);
      expect(worst(p.roles[2], p.roles[3])).toBeGreaterThanOrEqual(30);
    });

    it(`${theme}: every role and focus stand apart from the plain ink`, () => {
      for (const c of [...p.roles, p.fokus]) expect(worst(c, p.ink), c).toBeGreaterThanOrEqual(13);
    });

    it(`${theme}: nothing is red`, () => {
      for (const c of [...p.roles, p.fokus]) {
        const h = hue(c);
        expect(chroma(c) < 20 || h < 0 || h > 50, `${c} hue ${h.toFixed(0)}`).toBe(true);
      }
      // Focus is teal.
      expect(hue(p.fokus)).toBeGreaterThan(160);
      expect(hue(p.fokus)).toBeLessThan(215);
    });

    it(`${theme}: the CSS variables carry the palette`, () => {
      expect(boardCssVariables(theme as "light" | "dark")).toMatchObject({ "--rolle-1": p.roles[0], "--fokus": p.fokus });
    });
  }

  it("a test that would catch a bad palette: four roles and focus can't all be told apart by colour", () => {
    const p = PALETTES.light;
    const all = minDifference([...p.roles, p.fokus]);
    expect(Math.min(all.protan, all.deutan)).toBeLessThan(15);
  });

  it("roles 3 and 4 carry a sign besides colour, and a derivative is underlined in every family", () => {
    for (const s of ROLE_SLOTS) expect(ROLE_STYLES[s], s).toBeDefined();
    expect(ROLE_STYLES["3"].lines).toContain("over");
    expect(ROLE_STYLES["4"].lines).toContain("over");
    expect(ROLE_STYLES["3"].line).not.toBe(ROLE_STYLES["4"].line);
    for (const s of ["1d", "2d", "3d", "4d"] as const) expect(ROLE_STYLES[s].lines).toContain("under");
    for (const s of ["1", "2"] as const) expect(ROLE_STYLES[s].sign).toBe("");
    for (const s of ["3", "4", "3d", "4d", "operasjon", "hjelp", "luke"] as const) expect(ROLE_STYLES[s].sign).not.toBe("");
  });
});
