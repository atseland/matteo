"use client";

import { useContext, useEffect, useSyncExternalStore } from "react";
import { PointedContext, PointingContext } from "./pointing";

const KEY = "matteo:peketips-sett";
const CHANGED = "matteo:peketips";
/** For a browser without storage: remembered while the page is open. */
let dismissedHere = false;

function seen(): boolean {
  if (dismissedHere) return true;
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function dismiss() {
  dismissedHere = true;
  try {
    window.localStorage.setItem(KEY, "1");
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}

/**
 * Said once, above the first answer with something to point at: that a formula or a point can be asked about. It goes
 * when the student says so, or has pointed at something.
 */
export function PointingTip() {
  const point = useContext(PointingContext);
  const { pointer } = useContext(PointedContext);
  const gone = useSyncExternalStore(subscribe, seen, () => true);
  useEffect(() => {
    if (pointer && !seen()) dismiss();
  }, [pointer]);
  if (gone || !point) return null;
  return (
    <aside
      aria-label="Tips"
      className="on-dark mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] py-2 pl-4 pr-2 text-[0.9375rem] text-[var(--sidebar-text)]"
    >
      <p className="m-0 flex min-w-0 flex-1 basis-64 items-center gap-2.5">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" className="shrink-0">
          <circle cx="10" cy="10" r="8" fill="none" stroke="var(--mark-ring)" strokeWidth="2" />
          <circle cx="10" cy="10" r="3" fill="var(--mark-ring)" />
        </svg>
        Du kan trykke på en formel eller et punkt i svaret og spørre om akkurat det.
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="ml-auto min-h-11 rounded-full border border-[var(--sidebar-control)] px-4 font-medium hover:bg-[var(--sidebar-hover)]"
      >
        Skjønner
      </button>
    </aside>
  );
}
