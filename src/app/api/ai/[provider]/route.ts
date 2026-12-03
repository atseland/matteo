import { z } from "zod";
import { PgCredentialStore } from "@/lib/ai/credential-store";
import { getProviderOption } from "@/lib/ai/providers";
import { requireAccountUser, jsonError, readJsonWithLimit } from "@/lib/http";

const apiKeySchema = z.object({ apiKey: z.string().trim().min(10).max(500) });

/** Save an API key for a provider (replaces any existing credential). */
export async function PUT(request: Request, ctx: RouteContext<"/api/ai/[provider]">) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { provider: providerId } = await ctx.params;
  const option = getProviderOption(providerId);
  if (!option || option.devOnly) return jsonError(404, "Ukjent leverandør.");

  const body = await readJsonWithLimit(request, 2048);
  if (body === "too_large") return jsonError(413, "Forespørselen er for stor.");
  const parsed = apiKeySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "API-nøkkelen ser ikke gyldig ut.");

  await new PgCredentialStore(user.id).modify(providerId, async () => ({
    type: "api_key",
    key: parsed.data.apiKey,
  }));
  return Response.json({ ok: true });
}

/** Disconnect a provider: deletes the stored key or OAuth tokens. */
export async function DELETE(request: Request, ctx: RouteContext<"/api/ai/[provider]">) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { provider: providerId } = await ctx.params;
  if (!getProviderOption(providerId)) return jsonError(404, "Ukjent leverandør.");

  await new PgCredentialStore(user.id).delete(providerId);
  return Response.json({ ok: true });
}
