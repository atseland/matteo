import { getUser, jsonError } from "@/lib/http";
import { listConversations, startConversation } from "@/lib/repo/conversations";

export async function GET(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");
  return Response.json(await listConversations(user.id));
}

/** "Ny samtale": an empty conversation the user already has, or a new one. */
export async function POST(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");
  return Response.json(await startConversation(user.id));
}
