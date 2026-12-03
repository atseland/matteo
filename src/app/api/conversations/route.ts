import { requireUser, isUuid, jsonError } from "@/lib/http";
import { listConversations, startConversation } from "@/lib/repo/conversations";

/** The newest conversations; `?before=<conversation id>` returns the page after that one. */
export async function GET(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !isUuid(before)) return jsonError(400, "Invalid before");
  return Response.json(await listConversations(user.id, { before: before ?? undefined }));
}

/** "Ny samtale": an empty conversation the user already has, or a new one. */
export async function POST(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  return Response.json(await startConversation(user.id));
}
