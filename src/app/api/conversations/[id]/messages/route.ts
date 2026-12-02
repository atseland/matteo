import { isAnswering, type LoadedConversation } from "@/lib/chat-types";
import { getUser, isUuid, jsonError } from "@/lib/http";
import { getConversation, listMessages, type StoredMessage } from "@/lib/repo/conversations";

export async function GET(request: Request, ctx: RouteContext<"/api/conversations/[id]/messages">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { id } = await ctx.params;
  const conversation = isUuid(id) ? await getConversation(user.id, id) : null;
  if (!conversation) return jsonError(404, "Conversation not found");

  const messages = await listMessages(user.id, id);
  const body: LoadedConversation<StoredMessage> = {
    title: conversation.title,
    answering: isAnswering(conversation, messages.at(-1)),
    messages,
  };
  // Polled while the chat is open, so it must never come from a cache.
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
