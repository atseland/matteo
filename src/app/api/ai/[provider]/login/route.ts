import { startChatGPTLogin } from "@/lib/ai/chatgpt-login";
import { startOpenRouterLogin } from "@/lib/ai/openrouter-login";
import { getProviderOption } from "@/lib/ai/providers";
import { requireAccountUser, jsonError, rateLimited } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Start a provider sign-in. Returns the authorization URL and a login id. For ChatGPT the user finishes by posting
 * the redirect URL to /api/ai/login/[id]; OpenRouter returns to /api/ai/openrouter/callback by itself.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/ai/[provider]/login">) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { provider: providerId } = await ctx.params;
  const provider = getProviderOption(providerId);
  if (!provider?.oauthLabel) return jsonError(404, "Leverandøren støtter ikke innlogging.");

  const limit = await checkRateLimit(`oauth-login:${user.id}`, 10);
  if (!limit.allowed) {
    return rateLimited(limit.retryAfterSeconds, "For mange innloggingsforsøk. Prøv igjen senere.");
  }

  return Response.json(provider.id === "openrouter" ? await startOpenRouterLogin(user.id) : await startChatGPTLogin(user.id));
}
