"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * A wide formula scrolls sideways; a soft shadow at an edge says there is more that way. With `label`, the scroll area
 * is a keyboard stop (the arrow keys scroll it) while there is something to scroll to; leave it out inside a button.
 */
export function ScrollEdges({ html, label }: { html: string; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  // The same object for the same HTML, so a new shadow doesn't redraw the formula and lose the scroll position.
  const markup = useMemo(() => ({ __html: html }), [html]);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // KaTeX's fonts change a formula's width without changing the box it is cut off by.
    document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [measure, html]);
  const reachable = label !== undefined && (edges.left || edges.right);
  return (
    <span className="formel-scroll-wrap" data-more-left={edges.left || undefined} data-more-right={edges.right || undefined}>
      <span
        ref={ref}
        className="formel-scroll"
        onScroll={measure}
        {...(reachable ? { tabIndex: 0, role: "group", "aria-label": label } : {})}
        dangerouslySetInnerHTML={markup}
      />
    </span>
  );
}
