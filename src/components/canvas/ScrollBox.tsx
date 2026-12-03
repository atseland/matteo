"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A table or a sign chart scrolls sideways when it is wider than its place. While there is something to scroll to, it
 * is a keyboard stop with a name (the arrow keys scroll it); Safari gives a scrolling box none by itself.
 */
export function ScrollBox({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setOverflows(el.scrollWidth > el.clientWidth + 1));
    };
    schedule();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    // KaTeX's fonts change a table's width.
    document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [children]);
  return (
    <div ref={ref} className="lerret-rull" data-block="" {...(overflows ? { tabIndex: 0, role: "group", "aria-label": label } : {})}>
      {children}
    </div>
  );
}
