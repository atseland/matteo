import type { LoadedConversation } from "@/lib/chat-types";
import { getUser, isUuid, jsonError } from "@/lib/http";
import { getConversation, listMessages, type StoredMessage } from "@/lib/repo/conversations";

/**
 * The newest messages of a conversation, oldest first. `?before=<message id>` returns the page of older messages
 * before that one; `?limit=` asks for fewer.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/conversations/[id]/messages">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { id } = await ctx.params;
  const conversation = isUuid(id) ? await getConversation(user.id, id) : null;
  if (!conversation) return jsonError(404, "Conversation not found");

  const params = new URL(request.url).searchParams;
  const before = params.get("before");
  if (before !== null && !isUuid(before)) return jsonError(400, "Invalid before");
  const limit = Number(params.get("limit"));

  const { messages, hasMore } = await listMessages(user.id, id, {
    before: before ?? undefined,
    limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
  });
  const body: LoadedConversation<StoredMessage> = {
    title: conversation.title,
    answering: conversation.answering,
    hasMore,
    messages,
  };
  // Polled while the chat is open, so it must never come from a cache.
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
