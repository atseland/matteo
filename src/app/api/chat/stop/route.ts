import { z } from "zod";
import { stopTurn } from "@/lib/ai/turns";
import { getUser, jsonError, readJsonWithLimit } from "@/lib/http";
import { getConversation } from "@/lib/repo/conversations";

const requestSchema = z.object({ conversationId: z.uuid() });

/** The student stops the answer being written. What was written is saved, marked as stopped (see /api/chat). */
export async function POST(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const parsed = requestSchema.safeParse(await readJsonWithLimit(request, 1024));
  if (!parsed.success) return jsonError(400, "Ugyldig forespørsel.");
  const { conversationId } = parsed.data;
  if (!(await getConversation(user.id, conversationId))) return jsonError(404, "Fant ikke samtalen.");

  await stopTurn(conversationId);
  return new Response(null, { status: 204 });
}
