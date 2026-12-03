"use client";

import { useState } from "react";
import { announceTutorName, useTutorName } from "@/lib/client/tutor-name";
import { TUTOR_NAMES, type TutorName } from "@/lib/tutor-name";
import { choiceCard, choiceInput, savedLine } from "./choice";
import { SavedTick } from "./SavedTick";

/** Save the tutor's name; returns an error message, or null when it was saved. */
export async function saveTutorName(name: TutorName): Promise<string | null> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tutorName: name }),
  }).catch(() => null);
  if (!res?.ok) return "Fikk ikke lagret navnet. Prøv igjen.";
  announceTutorName(name);
  return null;
}

/** The two names as radio cards, in the wordmark's type. Saved as soon as one is picked. */
export function TutorNameChoice({
  name,
  value,
  onChange,
  size = "md",
}: {
  name: string;
  value: TutorName;
  onChange: (name: TutorName) => void;
  size?: "md" | "lg";
}) {
  return (
    <div className="flex flex-wrap gap-3">
      {TUTOR_NAMES.map((tutor) => (
        <label key={tutor} className={`${choiceCard} ${size === "lg" ? "min-h-14 min-w-[13rem] flex-1 sm:flex-none" : "min-h-[3.25rem] min-w-[11.25rem]"}`}>
          <input
            type="radio"
            name={name}
            value={tutor}
            checked={value === tutor}
            onChange={() => onChange(tutor)}
            className={choiceInput}
          />
          <span className={`wordmark ${size === "lg" ? "text-2xl" : "text-[1.375rem]"}`}>{tutor}</span>
        </label>
      ))}
    </div>
  );
}

/** What the student calls the tutor: Matteo, or Mattea for a female teacher. */
export function TutorNameSettings() {
  const current = useTutorName();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(name: TutorName) {
    setSaved(false);
    setError(await saveTutorName(name));
    setSaved(true);
  }

  return (
    <fieldset>
      <legend className="mb-1 text-[1.375rem] font-semibold">Læreren din</legend>
      <p className="mb-3.5 text-[var(--text-secondary)]">Samme lærer, to navn. Velg det du liker best.</p>
      <TutorNameChoice name="tutor-name" value={current} onChange={(name) => void choose(name)} />
      <p role={error ? "alert" : "status"} className={`mt-3 min-h-6 ${savedLine} ${error ? "text-[var(--error)]" : ""}`}>
        {error ?? (saved && (
          <>
            <SavedTick />
            Lagret. Læreren heter nå {current}.
          </>
        ))}
      </p>
    </fieldset>
  );
}
