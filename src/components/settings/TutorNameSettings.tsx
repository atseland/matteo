"use client";

import { useState } from "react";
import { announceTutorName, useTutorName } from "@/lib/client/tutor-name";
import { TUTOR_NAMES, type TutorName } from "@/lib/tutor-name";

/** What the student calls the tutor: Matteo, or Mattea for a female teacher. */
export function TutorNameSettings() {
  const current = useTutorName();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(name: TutorName) {
    setSaved(false);
    setError(null);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tutorName: name }),
    }).catch(() => null);
    if (!res?.ok) return setError("Fikk ikke lagret navnet. Prøv igjen.");
    announceTutorName(name);
    setSaved(true);
  }

  return (
    <section aria-labelledby="tutor-name-heading">
      <h2 id="tutor-name-heading" className="text-base font-semibold">
        Læreren din
      </h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">Hva vil du kalle læreren din?</p>
      <div role="radiogroup" aria-labelledby="tutor-name-heading" className="mt-3 flex flex-wrap gap-2">
        {TUTOR_NAMES.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={current === name}
            onClick={() => void choose(name)}
            className={
              current === name
                ? "min-h-11 rounded-xl bg-[var(--text-primary)] px-4 py-2 text-sm font-medium text-[var(--surface)]"
                : "min-h-11 rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            }
          >
            {name}
          </button>
        ))}
      </div>
      {saved && (
        <p role="status" className="mt-2 text-sm text-[var(--accent)]">
          ✓ Lagret. Læreren din heter nå {current}.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--error)]">
          {error}
        </p>
      )}
    </section>
  );
}
