import { z } from "zod";
import { DEMO_DAILY_LIMIT, DEMO_MODEL_NAME, DEMO_PROVIDER_ID, demoEnabled } from "@/lib/ai/demo";
import {
  createUserModels,
  CredentialsUnreadableError,
  getProviderOption,
  listConnectedProviders,
  listSelectableModels,
  PROVIDERS,
  resolveChatModel,
  setModelPreference,
} from "@/lib/ai/providers";
import { PgCredentialStore } from "@/lib/ai/credential-store";
import { guestAnswerLimit } from "@/lib/guest/config";
import { requireAccountUser, requireUser, jsonError, readJsonWithLimit } from "@/lib/http";

export type AiSettingsResponse = {
  providers: {
    id: string;
    name: string;
    description: string;
    oauthLabel?: string;
    loginKind?: "paste" | "redirect";
    devOnly?: boolean;
    apiKeyUrl: string;
    apiKeyPlaceholder: string;
    connection: "api_key" | "oauth" | null;
    /** The stored connection can't be read any more (a server key problem): the student has to connect again. */
    unreadable: boolean;
    models: { id: string; name: string; vision: boolean }[];
  }[];
  /** The model chat uses; `demo` when it is the server's demo tutor, because the student has no account connected. */
  selected: { providerId: string; modelId: string; name: string; demo?: { dailyLimit: number } } | null;
};

/** Providers, connection status, selectable models and the active model. */
export async function GET(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const models = createUserModels(user.id);
  const connected = await listConnectedProviders(user.id);
  const broken = await new PgCredentialStore(user.id).undecryptable();

  const providers = await Promise.all(
    PROVIDERS.map(async (provider) => {
      const connection = connected.find((c) => c.providerId === provider.id)?.type ?? null;
      const unreadable = broken.includes(provider.id);
      const available = connection && !unreadable ? await listSelectableModels(models, provider) : [];
      return {
        id: provider.id,
        name: provider.name,
        description: provider.description,
        oauthLabel: provider.oauthLabel,
        loginKind: provider.loginKind,
        devOnly: provider.devOnly,
        apiKeyUrl: provider.apiKeyUrl,
        apiKeyPlaceholder: provider.apiKeyPlaceholder,
        connection,
        unreadable: unreadable && Boolean(connection),
        models: available.map((m) => ({
          id: m.id,
          name: m.name,
          vision: m.input.includes("image"),
        })),
      };
    })
  );

  // Connections that can't be read don't fail the page: the cards say so, and the student connects again. The demo
  // tutor doesn't stand in for a connection that is only unreadable, as in the chat.
  let active = null;
  let unreadable = false;
  try {
    active = await resolveChatModel(user.id, models);
  } catch (error) {
    if (!(error instanceof CredentialsUnreadableError)) throw error;
    unreadable = true;
  }
  const body: AiSettingsResponse = {
    providers,
    selected: active
      ? { providerId: active.provider, modelId: active.id, name: active.name }
      : demoEnabled() && !unreadable
        ? {
            providerId: DEMO_PROVIDER_ID,
            modelId: "demo",
            name: DEMO_MODEL_NAME,
            demo: { dailyLimit: user.isAnonymous ? guestAnswerLimit() : DEMO_DAILY_LIMIT },
          }
        : null,
  };
  return Response.json(body);
}

const preferenceSchema = z.object({ providerId: z.string().max(100), modelId: z.string().max(200) });

/** Choose the model used for chat. */
export async function PUT(request: Request) {
  const session = await requireAccountUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const body = await readJsonWithLimit(request, 2048);
  if (body === "too_large") return jsonError(413, "Forespørselen er for stor.");
  const parsed = preferenceSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Ugyldig forespørsel.");
  const { providerId, modelId } = parsed.data;

  const provider = getProviderOption(providerId);
  if (!provider) return jsonError(400, "Ukjent leverandør.");

  const models = createUserModels(user.id);
  const selectable = await listSelectableModels(models, provider);
  if (!selectable.some((m) => m.id === modelId)) {
    return jsonError(400, "Modellen er ikke tilgjengelig for kontoen din.");
  }

  await setModelPreference(user.id, { providerId, modelId });
  return Response.json({ ok: true });
}
