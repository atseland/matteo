import { headers } from "next/headers";
import { auth } from "@/lib/auth";

export type SessionUser = { id: string; email: string; name: string };

/** The signed-in user, or null. Pass request headers in route handlers. */
export async function getUser(requestHeaders?: Headers): Promise<SessionUser | null> {
  const session = await auth.api.getSession({
    headers: requestHeaders ?? (await headers()),
  });
  return session?.user ?? null;
}

export function jsonError(status: number, message: string, extra?: Record<string, unknown>) {
  return Response.json({ error: message, ...extra }, { status });
}

export function rateLimited(retryAfterSeconds: number, message: string) {
  return Response.json(
    { error: message },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
