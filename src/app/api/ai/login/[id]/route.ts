import { z } from "zod";
import { cancelChatGPTLogin, completeChatGPTLogin, LoginError } from "@/lib/ai/chatgpt-login";
import { requireAccountUser, isUuid, jsonError, readJsonWithLimit } from "@/lib/http";

const codeSchema = z.object({ code: z.string().trim().min(1).max(4000) });

/** Finish a sign-in with the redirect URL the user copied from the address bar. */
export async function POST(request: Request, ctx: RouteContext<"/api/ai/login/[id]">) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(404, "Innloggingen finnes ikke lenger. Start på nytt.");

  const parsed = codeSchema.safeParse(await readJsonWithLimit(request, 16 * 1024));
  if (!parsed.success) return jsonError(400, "Lim inn hele adressen.");

  try {
    await completeChatGPTLogin(user.id, id, parsed.data.code);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof LoginError) return jsonError(error.status, error.message);
    throw error;
  }
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/ai/login/[id]">) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { id } = await ctx.params;
  if (isUuid(id)) await cancelChatGPTLogin(user.id, id);
  return Response.json({ ok: true });
}
