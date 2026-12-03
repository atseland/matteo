/**
 * Rules and messages for the login, signup and password forms. Shared by the forms (Norwegian messages instead of
 * the browser's own, which follow the browser's language), the auth config and the proxy, so it stays free of
 * server-only imports.
 */

export const MIN_PASSWORD_LENGTH = 8;
/** Better Auth's default upper limit. */
export const MAX_PASSWORD_LENGTH = 128;

export const PASSWORD_RULE = `Minst ${MIN_PASSWORD_LENGTH} tegn.`;

/** The rule, with how far the student has come while typing: "Minst 8 tegn. Du har skrevet 6." */
export function passwordRuleProgress(password: string): string {
  const n = password.length;
  return n > 0 && n < MIN_PASSWORD_LENGTH ? `${PASSWORD_RULE} Du har skrevet ${n}.` : PASSWORD_RULE;
}

/** One line on the login and signup pages about what the app is, for a first visit. */
export const APP_INTRO =
  "Mattehjelp for R1: still spørsmål, få forklart det du står fast på, og send bilde av utregningen din fra mobilen.";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const value = email.trim();
  if (!value) return "Skriv inn e-postadressen din.";
  if (!value.includes("@")) return "E-postadressen mangler @. Skriv den slik: navn@skole.no";
  if (!EMAIL_PATTERN.test(value)) return "Sjekk e-postadressen. Den skal se slik ut: navn@skole.no";
  return null;
}

/** `mode` "current" only checks that something was typed: an old password may predate the rules. */
export function validatePassword(password: string, mode: "current" | "new"): string | null {
  if (!password) return mode === "current" ? "Skriv inn passordet ditt." : "Velg et passord.";
  if (mode === "current") return null;
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Passordet må ha minst ${MIN_PASSWORD_LENGTH} tegn (nå har det ${password.length}).`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) return `Passordet kan ha maks ${MAX_PASSWORD_LENGTH} tegn.`;
  return null;
}

const AUTH_PAGES = ["/login", "/signup", "/reset-password"];

export function isAuthPage(pathname: string): boolean {
  return AUTH_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** A "path" that a browser could read as another host, or that holds backslashes or control characters. */
const isOtherHost = (path: string) => path.startsWith("//") || /[\\\u0000-\u001F\u007F]/.test(path);

/**
 * Where to go after logging in, from a `next` parameter: only a relative path on this site (never "//evil.example"
 * or "/\evil.example", which browsers treat as other hosts), and never back to an auth page. Null otherwise.
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 2000) return null;
  if (isOtherHost(value)) return null;
  const base = "http://matteo.invalid";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.origin !== base || isAuthPage(url.pathname)) return null;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Checked again on the result: resolving dot segments can turn "/..//evil.example" into "//evil.example".
  return isOtherHost(path) ? null : path;
}
