/**
 * How a sign-in that returns to the app (OpenRouter) ended, as a short code in the settings URL. The settings page
 * shows the message for the code; the URL never carries text of its own, so a crafted link can't put words on the page.
 */
export const LOGIN_FAILURES = {
  avbrutt: "Innloggingen ble avbrutt. Prøv igjen når du er klar.",
  utlopt: "Innloggingen tok for lang tid. Start på nytt.",
  "annen-okt": "Innloggingen hørte til en annen økt. Start på nytt fra denne siden.",
  avvist: "Leverandøren godtok ikke innloggingen. Start på nytt.",
} as const;

export type LoginFailure = keyof typeof LOGIN_FAILURES;

export function isLoginFailure(value: unknown): value is LoginFailure {
  return typeof value === "string" && Object.hasOwn(LOGIN_FAILURES, value);
}

/** Spending limit (USD) suggested on OpenRouter's page when a student signs in; they can change it there. */
export const OPENROUTER_SUGGESTED_LIMIT_USD = 5;
