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
