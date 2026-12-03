import { z } from "zod";
import { envInt } from "@/lib/env";
import { boardV2Enabled } from "@/lib/board/server/flag";
import { giacCas } from "@/lib/board/server/giac";
import { loadBoard } from "@/lib/board/server/store";
import { MAX_READING_LINE, MAX_READING_LINES, previewReading } from "@/lib/board/server/student-work";
import { isUuid, jsonError, rateLimited, readJsonWithLimit, requireUser } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { getConversation } from "@/lib/repo/conversations";

/** Checks of a corrected reading per student per hour: one per pause in typing. */
const READING_CHECK_LIMIT = envInt("READING_CHECK_RATE_LIMIT", 600, { min: 1 });

const bodySchema = z.object({
  field: z.string().regex(/^[a-z][a-z0-9]{0,11}$/),
  lines: z.array(z.string().max(MAX_READING_LINE)).min(1).max(MAX_READING_LINES),
});

/**
 * The student's corrections to the reading of a photo (board v2), checked with the CAS while they type: the field
 * and code's ring as the board would show them. Nothing is stored; «Ja, det stemmer» sends the lines with a message.
 * Only an unconfirmed reading on the session user's own board.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/conversations/[id]/avlesning">) {
  if (!boardV2Enabled()) return jsonError(404, "Not found");
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const body = await readJsonWithLimit(request, 16 * 1024);
  if (body === "too_large") return jsonError(413, "Arket er for langt.");
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Ugyldig avlesning.");

  const limit = await checkRateLimit(`avlesning:${user.id}`, READING_CHECK_LIMIT);
  if (!limit.allowed) return rateLimited(limit.retryAfterSeconds, "Arket er sjekket mange ganger. Vent litt og prøv igjen.");

  const { id } = await ctx.params;
  const conversation = isUuid(id) ? await getConversation(user.id, id) : null;
  if (!conversation) return jsonError(404, "Fant ikke samtalen.");

  const { board } = await loadBoard(user.id, id);
  const result = await previewReading(board, parsed.data.field, parsed.data.lines, giacCas({ timeoutMs: 8000, signal: request.signal }));
  if (!result.ok) return jsonError(result.status, result.message);
  return Response.json({ field: result.field, marks: result.marks }, { headers: { "Cache-Control": "no-store" } });
}
