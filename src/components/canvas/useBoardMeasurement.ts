"use client";

import { useEffect, useState, type RefObject } from "react";
import { measureBoard } from "./measure";
import type { Measurement } from "./marks";

/** Rounded to a tenth of a pixel, so a measurement that hasn't moved compares equal and doesn't render again. */
const key = (m: Measurement) => JSON.stringify(m, (_, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v));

export type Measured = {
  /** The last measurement, or null before the first. */
  value: Measurement | null;
  /** Whether it is of what is on the board now: its boxes may only be drawn on when it is. */
  fresh: boolean;
};

/**
 * The board's boxes, measured in a frame callback after every change: new content, a new layout, a reflow
 * (ResizeObserver on the board and its fields), a font that arrives, or something wide scrolled sideways.
 *
 * `paths` is what to find, `content` stands for what is drawn, and `layoutOf` for what the layout takes from a
 * measurement (how the columns are stacked, which equations are too wide): a change in either makes the last
 * measurement stale until the next frame. Nothing is measured before the board is `ready` (its columns are chosen).
 */
export function useBoardMeasurement(
  ref: RefObject<HTMLElement | null>,
  paths: readonly string[],
  content: string,
  ready: boolean,
  layoutOf: (m: Measurement | null) => string,
): Measured {
  const [measured, setMeasured] = useState<{ key: string; of: string; value: Measurement } | null>(null);
  const wanted = paths.join(" ");
  const of = `${content}\n${layoutOf(measured?.value ?? null)}`;

  useEffect(() => {
    const root = ref.current;
    if (!root || !ready) return;
    let frame = 0;
    let gone = false;
    const measure = () => {
      const value = measureBoard(root, wanted ? wanted.split(" ") : []);
      const k = key(value);
      setMeasured((old) => (old?.key === k && old.of === of ? old : { key: k, of, value }));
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
  }, [ref, wanted, of, ready]);

  return { value: measured?.value ?? null, fresh: measured?.of === of };
}
