/**
 * The board's role colours, light and dark, and the checks they must pass (palette.test.ts fails otherwise):
 *
 * - Text in a role colour has 4.5:1 against every board surface, the marker band included (WCAG 1.4.3); the focus
 *   colour also draws rings and arrows, so it has 3:1 as a graphic (1.4.11) and 4.5:1 as text.
 * - Role 1, role 2 and focus stay apart with normal vision and simulated protanopia and deuteranopia (Machado,
 *   Oliveira & Fernandes 2009, full severity, compared with CIEDE2000). Four roles and focus can't all stay apart at
 *   4.5:1, so roles 3 and 4 carry a sign as well (a dashed or dotted line over the term), and only need to stay apart
 *   from focus.
 * - Focus is teal and nothing is red: the student's maths is never marked in red.
 *
 * Colours are applied by CSS from data-r (src/components/canvas/), never as inline styles; these values are the source
 * for its custom properties (`boardCssVariables`).
 */
import type { RoleSlot } from "./roles";

export type Theme = "light" | "dark";

export type Palette = {
  /** The surfaces board text stands on: the board, the page, quiet panels, and the marker band (tusj). */
  surfaces: { board: string; paper: string; panel: string; band: string };
  /** Plain text on the board: every role must stand apart from it too. */
  ink: string;
  roles: [string, string, string, string];
  fokus: string;
  hjelp: string;
};

export const PALETTES: Record<Theme, Palette> = {
  light: {
    surfaces: { board: "#ffffff", paper: "#fafaf7", panel: "#f1f2ee", band: "#fdf0c4" },
    ink: "#17211c",
    roles: ["#2347c5", "#94480a", "#7a2fb8", "#4d6116"],
    fokus: "#0b6e67",
    hjelp: "#5c6862",
  },
  dark: {
    surfaces: { board: "#1f211f", paper: "#171816", panel: "#2a2c2a", band: "#3b3622" },
    ink: "#f2f3ef",
    roles: ["#8fb0ff", "#f2b25c", "#d7b0fb", "#c2e36a"],
    fokus: "#30b8a0",
    hjelp: "#a3a8a2",
  },
};

/** How a slot is drawn: its colour, and the sign that tells it apart without colour. */
export type RoleStyle = {
  color: "rolle-1" | "rolle-2" | "rolle-3" | "rolle-4" | "fokus" | "hjelp" | "tekst";
  /** Lines drawn with the term: under for a derivative (u′), over for roles 3 and 4. */
  lines: ("under" | "over")[];
  line: "solid" | "dashed" | "dotted";
  /** A box round the term: the operation done to both sides, and the gap. */
  frame: boolean;
  /** The sign in words, for the legend and the screen reader; empty when colour is backed by the name alone. */
  sign: string;
};

export const ROLE_STYLES: Record<RoleSlot, RoleStyle> = {
  "1": { color: "rolle-1", lines: [], line: "solid", frame: false, sign: "" },
  "2": { color: "rolle-2", lines: [], line: "solid", frame: false, sign: "" },
  "3": { color: "rolle-3", lines: ["over"], line: "dashed", frame: false, sign: "stiplet strek over" },
  "4": { color: "rolle-4", lines: ["over"], line: "dotted", frame: false, sign: "prikket strek over" },
  "1d": { color: "rolle-1", lines: ["under"], line: "solid", frame: false, sign: "strek under" },
  "2d": { color: "rolle-2", lines: ["under"], line: "solid", frame: false, sign: "strek under" },
  "3d": { color: "rolle-3", lines: ["over", "under"], line: "dashed", frame: false, sign: "stiplet strek over og under" },
  "4d": { color: "rolle-4", lines: ["over", "under"], line: "dotted", frame: false, sign: "prikket strek over og under" },
  fokus: { color: "fokus", lines: [], line: "solid", frame: false, sign: "" },
  operasjon: { color: "tekst", lines: [], line: "solid", frame: true, sign: "ramme" },
  hjelp: { color: "hjelp", lines: ["under"], line: "dashed", frame: false, sign: "stiplet strek under" },
  luke: { color: "fokus", lines: [], line: "solid", frame: true, sign: "ramme" },
};

/** The palette as CSS custom properties for one theme: --rolle-1 … --rolle-4, --fokus, --hjelp, --tusj-band. */
export function boardCssVariables(theme: Theme): Record<string, string> {
  const p = PALETTES[theme];
  return {
    "--rolle-1": p.roles[0],
    "--rolle-2": p.roles[1],
    "--rolle-3": p.roles[2],
    "--rolle-4": p.roles[3],
    "--fokus": p.fokus,
    "--hjelp": p.hjelp,
    "--tusj-band": p.surfaces.band,
  };
}

// --- colour science --------------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Lab = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (l: number) => {
  const v = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
};

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export type Vision = "normal" | "protan" | "deutan";

/** Machado et al. 2009, severity 1.0, applied in linear RGB. */
const CVD: Record<Exclude<Vision, "normal">, number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

/** The colour as seen with the given vision. */
export function simulate(hex: string, vision: Vision): RGB {
  const rgb = hexToRgb(hex);
  if (vision === "normal") return rgb;
  const lin = rgb.map(toLinear);
  return CVD[vision].map((row) => fromLinear(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])) as RGB;
}

export function rgbToLab([r, g, b]: RGB): Lab {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047;
  const y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  const z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000 colour difference. */
export function deltaE2000([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const rad = Math.PI / 180;
  const Cm = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h = (x: number, y: number) => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360);
  const h1p = h(a1p, b1);
  const h2p = h(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) dhp = Math.abs(h2p - h1p) <= 180 ? h2p - h1p : h2p - h1p > 180 ? h2p - h1p - 360 : h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
  const Lpm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hpm = h1p + h2p;
  if (C1p * C2p !== 0) hpm = Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hpm - 30) * rad) + 0.24 * Math.cos(2 * hpm * rad) + 0.32 * Math.cos((3 * hpm + 6) * rad) - 0.2 * Math.cos((4 * hpm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hpm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lpm - 50) ** 2) / Math.sqrt(20 + (Lpm - 50) ** 2);
  const Sc = 1 + 0.045 * Cpm;
  const Sh = 1 + 0.015 * Cpm * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

/** The difference between two colours as seen with the given vision. */
export function difference(a: string, b: string, vision: Vision): number {
  return deltaE2000(rgbToLab(simulate(a, vision)), rgbToLab(simulate(b, vision)));
}

/** The smallest difference between any two of the colours, per vision. */
export function minDifference(colors: readonly string[]): Record<Vision, number> {
  const out = { normal: Infinity, protan: Infinity, deutan: Infinity };
  for (const vision of ["normal", "protan", "deutan"] as const) {
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) out[vision] = Math.min(out[vision], difference(colors[i], colors[j], vision));
    }
  }
  return out;
}

/** Hue angle in CIELab, in degrees: red sits near 20–45°. */
export function hue(hex: string): number {
  const [, a, b] = rgbToLab(hexToRgb(hex));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

/** Chroma in CIELab: how far from grey. */
export function chroma(hex: string): number {
  const [, a, b] = rgbToLab(hexToRgb(hex));
  return Math.hypot(a, b);
}
