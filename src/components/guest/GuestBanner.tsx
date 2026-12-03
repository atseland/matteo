"use client";

import Link from "next/link";
import { daysLabel, GITHUB_URL } from "@/lib/guest/messages";
import { useGuestDays } from "./GuestContext";

/** Links with a 44px touch target that doesn't make the line taller. */
const linkClass = "-my-2 inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)] hover:underline";

/** Tells a guest what they are using and for how long. Shows nothing to anyone else. */
export function GuestBanner() {
  const days = useGuestDays();
  if (days === null) return null;
  return (
    <aside
      aria-label="Gjestemodus"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-2.5 text-center text-[13px] leading-snug text-[var(--text-secondary)]"
    >
      <p>Du prøver Matteo som gjest. Samtalene slettes etter {daysLabel(days)}.</p>
      <p className="flex gap-x-4">
        <Link href="/signup" className={linkClass}>
          Lag en konto
        </Link>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={linkClass}>
          Koden på GitHub
        </a>
      </p>
    </aside>
  );
}
