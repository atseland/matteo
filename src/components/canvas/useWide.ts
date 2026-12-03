"use client";

import { useEffect, useState, type RefObject } from "react";
import { WIDE_FROM } from "./layout";

/**
 * Whether the canvas is wide enough for two columns. One column until the first frame, so the board is read in the
 * order it was written before anything is known about the screen.
 */
export function useWide(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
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
