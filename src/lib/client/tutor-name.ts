"use client";

import { useEffect, useState } from "react";
import { DEFAULT_TUTOR_NAME, isTutorName, TUTOR_NAME_EVENT, type TutorName } from "@/lib/tutor-name";

let cached: TutorName | null = null;
let loading: Promise<TutorName> | null = null;

function load(): Promise<TutorName> {
  loading ??= fetch("/api/settings")
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => (cached = isTutorName(body?.tutorName) ? body.tutorName : DEFAULT_TUTOR_NAME))
    .catch(() => DEFAULT_TUTOR_NAME)
    .finally(() => (loading = null));
  return loading;
}

/** Tell open parts of the page that the student picked another name. */
export function announceTutorName(name: TutorName) {
  cached = name;
  window.dispatchEvent(new CustomEvent(TUTOR_NAME_EVENT, { detail: name }));
}

/** What the student calls the tutor (Matteo until it has loaded). */
export function useTutorName(): TutorName {
  const [name, setName] = useState<TutorName>(cached ?? DEFAULT_TUTOR_NAME);
  useEffect(() => {
    if (!cached) void load().then(setName);
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (isTutorName(detail)) setName(detail);
    };
    window.addEventListener(TUTOR_NAME_EVENT, onChange);
    return () => window.removeEventListener(TUTOR_NAME_EVENT, onChange);
  }, []);
  return name;
}
