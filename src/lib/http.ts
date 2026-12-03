import { headers } from "next/headers";
import { auth, emailVerificationRequired } from "@/lib/auth";
import { GUEST_CONNECT_MESSAGE, GUEST_ERRORS } from "@/lib/guest/messages";

/** `isAnonymous`: a guest, who tries Matteo without an account (src/lib/guest/). */
export type SessionUser = { id: string; email: string; name: string; isAnonymous?: boolean | null };

export const UNVERIFIED_EMAIL_MESSAGE = "Bekreft e-postadressen din først. Sjekk innboksen for lenken vi sendte.";

/** The session's user, with whether the address is confirmed. Null without a session. */
async function sessionUser(requestHeaders?: Headers) {
  const session = await auth.api.getSession({
    headers: requestHeaders ?? (await headers()),
  });
  return session?.user ?? null;
}

/** A guest has no address to confirm. */
const unconfirmed = (user: { emailVerified: boolean; isAnonymous?: boolean | null }) =>
  emailVerificationRequired() && !user.emailVerified && !user.isAnonymous;

/**
 * The signed-in user, or null. Pass request headers in route handlers.
 *
 * With REQUIRE_EMAIL_VERIFICATION=1, a session whose address isn't confirmed (made before the flag was turned on)
 * counts as no user in route handlers, so it reaches nothing paid or stored. Pages (no headers) still load, so the
 * proxy's redirect between /login and /chat can't loop. Routes that want the precise 403 use requireUser().
 */
export async function getUser(requestHeaders?: Headers): Promise<SessionUser | null> {
  const user = await sessionUser(requestHeaders);
  if (user && requestHeaders && unconfirmed(user)) return null;
  return user;
}

/** Like getUser for route handlers, but says why: 401 without a session, 403 with an unconfirmed address. */
export async function requireUser(
  requestHeaders: Headers
): Promise<{ user: SessionUser } | { response: Response }> {
  const user = await sessionUser(requestHeaders);
  if (!user) return { response: jsonError(401, "Du må logge inn.") };
  if (unconfirmed(user)) {
    return { response: jsonError(403, UNVERIFIED_EMAIL_MESSAGE, { code: "EMAIL_NOT_VERIFIED" }) };
  }
  return { user };
}

/**
 * Like requireUser, but not for guests: for what needs a real account, such as storing an AI credential. A guest gets
 * a 403.
 */
export async function requireAccountUser(
  requestHeaders: Headers
): Promise<{ user: SessionUser } | { response: Response }> {
  const session = await requireUser(requestHeaders);
  if ("response" in session || !session.user.isAnonymous) return session;
  return { response: jsonError(403, GUEST_CONNECT_MESSAGE, { code: GUEST_ERRORS.notAllowed.code }) };
}

export function jsonError(status: number, message: string, extra?: Record<string, unknown>) {
  return Response.json({ error: message, ...extra }, { status });
}

export function rateLimited(retryAfterSeconds: number, message: string, extra?: Record<string, unknown>) {
  return Response.json(
    { error: message, ...extra },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}

/**
 * Read a request body, giving up once it exceeds `maxBytes`. Route handlers
 * have no default body limit, so this stops a huge upload from being buffered
 * in memory. Checks Content-Length first, then counts streamed bytes.
 */
export async function readBodyWithLimit(
  request: Request,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer> | "too_large"> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return "too_large";
  if (!request.body) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Parse a JSON body of at most `maxBytes`. Returns null for invalid JSON. */
export async function readJsonWithLimit(request: Request, maxBytes: number): Promise<unknown> {
  const body = await readBodyWithLimit(request, maxBytes);
  if (body === "too_large") return body;
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
