import { envInt } from "@/lib/env";
import { requireUser, isUuid, jsonError, rateLimited } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

/** Fetches of a board per student per hour: a reload, an answer's end and the other device's changes each take one. */
const BOARD_RATE_LIMIT = envInt("BOARD_RATE_LIMIT", 600, { min: 1 });
import { boardV2Enabled } from "@/lib/board/server/flag";
import { boardHistory } from "@/lib/board/server/history";
import { getConversation } from "@/lib/repo/conversations";

/**
 * The board v2 of a conversation (TAVLE_V2=1): the drawn board as it stands, and what each step said, so a reload
 * restores the board and the chat's sentences. Only the session user's own conversation; never a gap's fasit.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/conversations/[id]/board">) {
  if (!boardV2Enabled()) return jsonError(404, "Not found");
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  const limit = await checkRateLimit(`board:${user.id}`, BOARD_RATE_LIMIT);
  if (!limit.allowed) return rateLimited(limit.retryAfterSeconds, "Tavla er hentet mange ganger. Vent litt og last inn på nytt.");

  const { id } = await ctx.params;
  const conversation = isUuid(id) ? await getConversation(user.id, id) : null;
  if (!conversation) return jsonError(404, "Conversation not found");

  const history = await boardHistory(user.id, id);
  return Response.json(history, { headers: { "Cache-Control": "no-store" } });
}
