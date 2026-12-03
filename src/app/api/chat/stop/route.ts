import { z } from "zod";
import { stopTurn } from "@/lib/ai/turns";
import { requireUser, jsonError, readJsonWithLimit } from "@/lib/http";
import { getConversation, markAnswerStopped } from "@/lib/repo/conversations";

const requestSchema = z.object({ conversationId: z.uuid() });

/** The student stops the answer being written. What was written is saved, marked as stopped (see /api/chat). */
export async function POST(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const parsed = requestSchema.safeParse(await readJsonWithLimit(request, 1024));
  if (!parsed.success) return jsonError(400, "Ugyldig forespørsel.");
  const { conversationId } = parsed.data;
  if (!(await getConversation(user.id, conversationId))) return jsonError(404, "Fant ikke samtalen.");

  // A turn that has not started yet (the reservation is taken, the turn not registered) can only be stopped through
  // the reservation; one that runs is aborted, here and on the other instances.
  await markAnswerStopped(user.id, conversationId);
  await stopTurn(conversationId);
  return new Response(null, { status: 204 });
}
