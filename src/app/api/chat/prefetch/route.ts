import { after } from "next/server";
import { z } from "zod";
import { boardV2Enabled } from "@/lib/board/server/flag";
import { MAX_MESSAGE_LENGTH, MIN_DRAFT_LENGTH } from "@/lib/chat-types";
import { envInt } from "@/lib/env";
import { jsonError, readJsonWithLimit, requireUser } from "@/lib/http";
import { opperConfigured } from "@/lib/opper";
import { queryEmbeddings } from "@/lib/rag/query-embeddings";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeText } from "@/lib/validation";

/** Drafts per student per minute; past it, drafts are ignored until the minute is over. */
const PREFETCH_RATE_LIMIT = envInt("PREFETCH_RATE_LIMIT", 20, { min: 1 });

const requestSchema = z.object({ text: z.string().max(MAX_MESSAGE_LENGTH * 2) });

/**
 * The student's draft while they type (board v2): its query embedding is fetched now, on the server's Opper key, and
 * kept for this student only, so the search for the question doesn't wait for Opper when it is sent
 * (src/lib/rag/query-embeddings.ts). Nothing is stored but a hash and the vector, in memory; nothing is logged.
 * Always a quick 204 the client ignores: a draft that isn't fetched only means the search waits as before.
 */
export async function POST(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  if (!boardV2Enabled()) return jsonError(404, "Ikke tilgjengelig.");

  const body = await readJsonWithLimit(request, 16 * 1024);
  if (body === "too_large") return jsonError(413, "Utkastet er for langt.");
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Ugyldig forespørsel.");
  // The same text the chat route searches with, so a sent draft finds its embedding.
  const text = sanitizeText(parsed.data.text).trim();
  if (text.length < MIN_DRAFT_LENGTH || text.length > MAX_MESSAGE_LENGTH || !opperConfigured()) return new Response(null, { status: 204 });

  const limit = await checkRateLimit(`prefetch:${user.id}`, PREFETCH_RATE_LIMIT, 60_000);
  if (!limit.allowed) return new Response(null, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });

  const vector = queryEmbeddings().prefetch(user.id, text);
  after(() => vector.then(() => undefined));
  return new Response(null, { status: 204 });
}
