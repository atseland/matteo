/**
 * The tutor's name. The app is Matteo; a student can call the tutor Mattea instead, for a female teacher. Client-safe:
 * the settings page, the chat and the server prompt all use it.
 */
export const TUTOR_NAMES = ["Matteo", "Mattea"] as const;
export type TutorName = (typeof TUTOR_NAMES)[number];
export const DEFAULT_TUTOR_NAME: TutorName = "Matteo";

export function isTutorName(value: unknown): value is TutorName {
  return typeof value === "string" && (TUTOR_NAMES as readonly string[]).includes(value);
}

/** Fired in the browser when the student picks another name, so open parts of the page follow. */
export const TUTOR_NAME_EVENT = "tutor-name-changed";
