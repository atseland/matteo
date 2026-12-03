"use client";

import { useState } from "react";
import { saveTutorName, TutorNameChoice } from "@/components/settings/TutorNameSettings";
import type { TutorName } from "@/lib/tutor-name";

/** Step 1 on «Kom i gang»: what to call the tutor, saved as soon as it is picked. */
export function WelcomeTutorName({ initial }: { initial: TutorName }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: TutorName) {
    const previous = name;
    setName(next);
    const failed = await saveTutorName(next);
    setError(failed);
    if (failed) setName(previous);
  }

  return (
    <fieldset className="flex flex-col">
      <legend className="mb-3 text-xl font-semibold">1. Hva vil du kalle læreren din?</legend>
      <div className="max-w-[32.5rem]">
        <TutorNameChoice name="tutor-name" value={name} onChange={(n) => void choose(n)} size="lg" />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[var(--error)]">
          {error}
        </p>
      )}
    </fieldset>
  );
}
