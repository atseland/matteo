import { anonymousClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { GUEST_ERRORS } from "@/lib/guest/messages";

export const authClient = createAuthClient({ plugins: [anonymousClient()] });

/** Norwegian messages for the Better Auth error codes users can trigger. */
const AUTH_ERRORS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Feil e-post eller passord.",
  USER_ALREADY_EXISTS: "Det finnes allerede en konto med denne e-postadressen.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Det finnes allerede en konto med denne e-postadressen.",
  PASSWORD_TOO_SHORT: "Passordet må ha minst 8 tegn.",
  PASSWORD_TOO_LONG: "Passordet er for langt.",
  INVALID_EMAIL: "Ugyldig e-postadresse.",
  INVALID_TOKEN: "Lenken er ugyldig eller utløpt. Be om en ny.",
  EMAIL_NOT_VERIFIED: "Bekreft e-postadressen din først. Vi har sendt deg en ny lenke, så sjekk innboksen (og søppelposten).",
  SIGNUP_LIMIT_REACHED: "Det er for mange nye kontoer i dag. Prøv igjen i morgen.",
  ...Object.fromEntries(Object.values(GUEST_ERRORS).map((e) => [e.code, e.message])),
};

export function authErrorMessage(error: { code?: string; message?: string; status?: number }): string {
  if (error.code && AUTH_ERRORS[error.code]) return AUTH_ERRORS[error.code];
  if (error.status === 429) return "For mange forsøk. Vent litt og prøv igjen.";
  return "Noe gikk galt. Prøv igjen.";
}
