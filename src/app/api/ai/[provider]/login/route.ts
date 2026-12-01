import { LoginBusyError, startOAuthLogin } from "@/lib/ai/oauth-login";
import { getProviderOption } from "@/lib/ai/providers";
import { getUser, jsonError, rateLimited } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

/** Start an OAuth sign-in (e.g. "Sign in with ChatGPT"). Poll /api/ai/login/[id] for progress. */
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

  try {
    return Response.json(await startOAuthLogin(user.id, provider.id));
  } catch (error) {
    if (error instanceof LoginBusyError) {
      return jsonError(409, "Noen andre logger inn akkurat nå. Prøv igjen om et par minutter.");
    }
    throw error;
  }
}
