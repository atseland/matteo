import { startOAuthLogin } from "@/lib/ai/oauth-login";
import { getProviderOption } from "@/lib/ai/providers";
import { getUser, jsonError } from "@/lib/http";

/** Start an OAuth sign-in (e.g. "Sign in with ChatGPT"). Poll /api/ai/login/[id] for progress. */
export async function POST(request: Request, ctx: RouteContext<"/api/ai/[provider]/login">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { provider: providerId } = await ctx.params;
  const provider = getProviderOption(providerId);
  if (!provider?.oauthLabel) return jsonError(404, "Leverandøren støtter ikke innlogging.");

  return Response.json(await startOAuthLogin(user.id, provider.id));
}
