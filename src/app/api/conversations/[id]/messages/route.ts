import { boardV2Enabled } from "@/lib/board/server/flag";
import { stepsOfMessages } from "@/lib/board/server/history";
import { offerForPage } from "@/lib/board/server/practice";
import type { LoadedConversation } from "@/lib/chat-types";
import { requireUser, isUuid, jsonError } from "@/lib/http";
import { getConversation, listMessages, type StoredMessage } from "@/lib/repo/conversations";

/**
 * The newest messages of a conversation, oldest first. `?before=<message id>` returns the page of older messages
 * before that one; `?limit=` asks for fewer.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/conversations/[id]/messages">) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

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
    // A practice offer's seeds stay on the server.
    messages: messages.map((m) => ({ ...m, ui: m.ui.map((u) => (u.kind === "ovelse" ? offerForPage(u) : u)) })),
    ...(boardV2Enabled() ? { board: true, steps: await stepsOfMessages(user.id, id, messages.map((m) => m.id)) } : {}),
  };
  // Polled while the chat is open, so it must never come from a cache.
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
