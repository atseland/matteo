"use client";

import { useEffect, useState, type RefObject } from "react";
import { measureBoard } from "./measure";
import type { Measurement } from "./marks";

/** Rounded to a tenth of a pixel, so a measurement that hasn't moved compares equal and doesn't render again. */
const key = (m: Measurement) => JSON.stringify(m, (_, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v));

/**
 * The board's boxes, measured in a frame callback after every change: new content, a reflow (ResizeObserver on the
 * board and its fields), a font that arrives, or a wide formula scrolled sideways. Null until the first measurement.
 * `paths` is what to find, `content` anything whose change redraws the board, and nothing is measured before the
 * board is `ready` (its columns are chosen).
 */
export function useBoardMeasurement(ref: RefObject<HTMLElement | null>, paths: readonly string[], content: unknown, ready: boolean): Measurement | null {
  const [measured, setMeasured] = useState<{ key: string; value: Measurement } | null>(null);
  const wanted = paths.join(" ");

  useEffect(() => {
    const root = ref.current;
    if (!root || !ready) return;
    let frame = 0;
    let gone = false;
    const measure = () => {
      const value = measureBoard(root, wanted ? wanted.split(" ") : []);
      const k = key(value);
      setMeasured((old) => (old?.key === k ? old : { key: k, value }));
    };
    const schedule = () => {
      if (gone) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(root);
    // A field can reflow without the board changing size.
    for (const el of root.querySelectorAll("[data-obj], [data-line]")) observer?.observe(el);
    root.addEventListener("scroll", schedule, true);
    document.fonts?.ready.then(schedule);
    document.fonts?.addEventListener?.("loadingdone", schedule);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      root.removeEventListener("scroll", schedule, true);
      document.fonts?.removeEventListener?.("loadingdone", schedule);
    };
  }, [ref, wanted, content, ready]);

  return measured?.value ?? null;
}
