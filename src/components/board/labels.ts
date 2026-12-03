import { holeName, isHole } from "@/lib/graph-data";
import type { Board } from "@/lib/ui-types";

/** A number as Norwegian text: decimal comma, real minus sign. */
export const fmt = (v: number) =>
  Math.abs(v) < 1e-9 ? "0" : String(Number(v.toPrecision(3))).replace(".", ",").replace("-", "−");

/** What the student points at on the board's graph, in words: «kurven f ved x ≈ 3,5», «hull ved x = 2», «punktet (1; 2)». */
export function boardGraphLabel(label: string, x: number, y: number, open?: boolean, curve?: string): string {
  // A point said to be open is a hole whatever it is named, also «kurven (2, 4)».
  if (open) return holeName(x, "hull", curve);
  if (label.startsWith("kurven")) return `${label} ved x ≈ ${fmt(x)}`;
  if (label === "punktet") return `punktet (${fmt(x)}; ${fmt(y)})`;
  return isHole(label, open) ? holeName(x, "hull", curve) : `${label} (${fmt(x)}; ${fmt(y)})`;
}

/** A line's status as the list and screen readers say it. «riktig» only with the check the CAS confirmed. */
export const statusLabel = ({ status, check }: Board["lines"][number]) =>
  status === "din_tur" ? "din tur" : status === "riktig" && check ? "riktig" : "";

/** The lines an answer points the student to: those the tutor marked or left to the student; at most three. */
export function notableLines(board: Board): number[] {
  const lines = new Set<number>(board.marks.map((m) => m.line));
  board.lines.forEach((l, i) => l.status === "din_tur" && lines.add(i + 1));
  return [...lines].sort((a, b) => a - b).slice(0, 3);
}
