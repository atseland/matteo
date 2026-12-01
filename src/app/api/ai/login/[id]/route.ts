import { z } from "zod";
import { cancelOAuthLogin, getOAuthLogin, submitOAuthCode } from "@/lib/ai/oauth-login";
import { getUser, jsonError } from "@/lib/http";

/** Poll the state of an OAuth sign-in. */
export async function GET(request: Request, ctx: RouteContext<"/api/ai/login/[id]">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const login = getOAuthLogin(user.id, (await ctx.params).id);
  return login ? Response.json(login) : jsonError(404, "Innloggingen finnes ikke lenger.");
}

const codeSchema = z.object({ code: z.string().trim().min(1).max(4000) });

/** Submit the redirect URL the user copied from the browser's address bar. */
export async function POST(request: Request, ctx: RouteContext<"/api/ai/login/[id]">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const parsed = codeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Lim inn hele adressen.");

  const login = submitOAuthCode(user.id, (await ctx.params).id, parsed.data.code);
  return login ? Response.json(login) : jsonError(404, "Innloggingen finnes ikke lenger.");
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/ai/login/[id]">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  cancelOAuthLogin(user.id, (await ctx.params).id);
  return Response.json({ ok: true });
}
