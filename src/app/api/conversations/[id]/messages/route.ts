import { getUser, isUuid, jsonError } from "@/lib/http";
import { getConversation, listMessages } from "@/lib/repo/conversations";

export async function GET(request: Request, ctx: RouteContext<"/api/conversations/[id]/messages">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { id } = await ctx.params;
  if (!isUuid(id) || !(await getConversation(user.id, id))) {
    return jsonError(404, "Conversation not found");
  }
  return Response.json(await listMessages(user.id, id));
}
