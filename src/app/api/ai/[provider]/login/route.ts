import { startChatGPTLogin } from "@/lib/ai/chatgpt-login";
import { getProviderOption } from "@/lib/ai/providers";
import { getUser, jsonError, rateLimited } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Start "Sign in with ChatGPT". Returns the authorization URL and a login id;
 * the user finishes by posting the redirect URL to /api/ai/login/[id].
 */
export async function POST(request: Request, ctx: RouteContext<"/api/ai/[provider]/login">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { provider: providerId } = await ctx.params;
  const provider = getProviderOption(providerId);
  if (!provider?.oauthLabel) return jsonError(404, "Leverandøren støtter ikke innlogging.");

  const limit = await checkRateLimit(`oauth-login:${user.id}`, 10);
  if (!limit.allowed) {
    return rateLimited(limit.retryAfterSeconds, "For mange innloggingsforsøk. Prøv igjen senere.");
  }

  return Response.json(await startChatGPTLogin(user.id));
}
