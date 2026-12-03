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

/** What the student points at right now (the chip above the input), and how to let go of it. */
export const PointedContext = createContext<{ pointer: Pointer | null; clear: () => void }>({ pointer: null, clear: () => {} });

/** The stored message an answer is, so a pointer at its graph says which one; null while it isn't known. */
export const AnswerIdContext = createContext<string | null>(null);

/** Fired on what the tutor points at, so a graph showing its table can turn back to the drawing. */
export const SHOW_GRAPH_EVENT = "matteo:vis-graf";

const MARKED_MS = 6000;
const MARKED = "se-her";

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
  element.dispatchEvent(new CustomEvent(SHOW_GRAPH_EVENT, { bubbles: true }));
  // The figure is scrolled to, not the small point inside it.
  const scrollTarget = h.target === "figure" && h.point ? element.closest("[data-figur]") ?? element : element;
  scrollTarget.scrollIntoView({ behavior: prefersLessMotion() ? "instant" : "smooth", block: "nearest" });
  // The tutor's yellow marker («Se her»), for a few seconds; the same element pointed at twice starts over.
  window.clearTimeout(timers.get(element));
  element.classList.add(MARKED);
  timers.set(element, window.setTimeout(() => element.classList.remove(MARKED), MARKED_MS));
}

const timers = new WeakMap<Element, number>();
