import { getUser, jsonError } from "@/lib/http";
import { createConversation, listConversations } from "@/lib/repo/conversations";

export async function GET(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");
  return Response.json(await listConversations(user.id));
}

export async function POST(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");
  return Response.json(await createConversation(user.id));
}
