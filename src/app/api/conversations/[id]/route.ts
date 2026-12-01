import { getUser, isUuid, jsonError } from "@/lib/http";
import { deleteConversation } from "@/lib/repo/conversations";

export async function DELETE(request: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { id } = await ctx.params;
  if (!isUuid(id) || !(await deleteConversation(user.id, id))) {
    return jsonError(404, "Conversation not found");
  }
  return Response.json({ ok: true });
}
