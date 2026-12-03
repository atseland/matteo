"use client";

import { createContext } from "react";
import { prefersLessMotion } from "@/lib/client/display";
import { formulaKey, type Highlight, type Pointer } from "@/lib/ui-types";

/**
 * Pointing both ways. The student points at a formula or a marked point in an answer to ask about it (the
 * conversation page provides `PointingContext`); the tutor points with its `pek` tool, which lights the element up.
 * Elements are found by data attributes: data-formel (a display formula, by formulaKey of its LaTeX), data-figur
 * (a graph) and data-punkt ("<graph>:<point label>").
 */
export const PointingContext = createContext<((pointer: Pointer) => void) | null>(null);

const GLOW_MS = 2600;

/** Light up what the tutor points at: the latest match on the page, scrolled into view. */
export function highlightOnPage(h: Highlight) {
  const selector =
    h.target === "formula"
      ? `[data-formel="${CSS.escape(formulaKey(h.latex))}"]`
      : h.point
        ? `[data-punkt="${CSS.escape(`${h.figure}:${h.point}`)}"]`
        : `[data-figur="${CSS.escape(h.figure)}"]`;
  const matches = document.querySelectorAll<HTMLElement | SVGElement>(selector);
  const element = matches[matches.length - 1];
  if (!element) return;
  // The figure is scrolled to, not the small point inside it.
  const scrollTarget = h.target === "figure" && h.point ? element.closest("[data-figur]") ?? element : element;
  scrollTarget.scrollIntoView({ behavior: prefersLessMotion() ? "instant" : "smooth", block: "nearest" });
  element.classList.remove("pek-glow");
  // Restart the animation when the same element is pointed at twice.
  void element.getBoundingClientRect();
  element.classList.add("pek-glow");
  window.setTimeout(() => element.classList.remove("pek-glow"), GLOW_MS);
}
