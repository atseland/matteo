"use client";

import { useEffect, useState, type RefObject } from "react";
import { WIDE_FROM } from "./layout";

/**
 * Whether the canvas is wide enough for two columns; null until the first frame. Until then the board stands in one
 * column, in the order it was written, and nothing is marked on it.
 */
export function useWide(ref: RefObject<HTMLElement | null>): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWide(el.clientWidth >= WIDE_FROM));
    };
    schedule();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [ref]);
  return wide;
}
