import { completeOpenRouterLogin, OpenRouterLoginError } from "@/lib/ai/openrouter-login";
import { getUser } from "@/lib/http";

/** Where the app's own pages are; behind a proxy the request URL may be an internal one. */
const page = (path: string, request: Request) => new URL(path, process.env.BETTER_AUTH_URL ?? request.url);

/**
 * OpenRouter sends the browser back here after the student approves (or declines) the sign-in. The student's own
 * session finishes their own pending login, then lands on the settings page with a result code.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/ai/[provider]/callback">) {
  const { provider } = await ctx.params;
  if (provider !== "openrouter") return new Response("Not found", { status: 404 });

  const user = await getUser(request.headers);
  if (!user) return Response.redirect(page("/login", request), 303);
  // Guests can't store credentials; their settings page says so.
  if (user.isAnonymous) return Response.redirect(page("/settings", request), 303);

  const params = new URL(request.url).searchParams;
  try {
    await completeOpenRouterLogin(user.id, { code: params.get("code"), state: params.get("state"), error: params.get("error") });
    return Response.redirect(page("/settings?login=ok&provider=openrouter", request), 303);
  } catch (error) {
    if (error instanceof OpenRouterLoginError) return Response.redirect(page(`/settings?login=${error.reason}`, request), 303);
    throw error;
  }
}
