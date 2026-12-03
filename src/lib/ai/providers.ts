import { randomUUID } from "node:crypto";
import {
  createModels,
  type Api,
  type AuthContext,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { query, queryOne } from "@/lib/db";
import { PgCredentialStore } from "./credential-store";

/**
 * Providers a user can connect. Each user brings their own account, so the
 * app owner never pays for model usage. "Sign in with ChatGPT" uses OpenAI's
 * official OAuth flow for agents; the others take an API key.
 */
export type ProviderId = "openai" | "google" | "anthropic" | "openrouter" | "openai-codex";

export type ProviderOption = {
  id: ProviderId;
  name: string;
  description: string;
  /** Label for the OAuth sign-in button, when the provider supports it. */
  oauthLabel?: string;
  /**
   * How the sign-in returns: "paste" (Sign in with ChatGPT's public client may only return to 127.0.0.1, so the user
   * pastes the address) or "redirect" (back to the app by itself).
   */
  loginKind?: "paste" | "redirect";
  apiKeyUrl: string;
  apiKeyPlaceholder: string;
  /** Model ids tried in order when the user hasn't picked one. */
  preferredModels: string[];
  /** Local testing only: connected by a script, never by the student, and absent in production. */
  devOnly?: boolean;
};

const STUDENT_PROVIDERS: readonly ProviderOption[] = [
  {
    id: "openai",
    name: "ChatGPT / OpenAI",
    description: "Logg inn med ChatGPT-abonnementet ditt (Plus/Pro), eller bruk en API-nøkkel.",
    oauthLabel: "Logg inn med ChatGPT",
    loginKind: "paste",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    apiKeyPlaceholder: "sk-...",
    // Chosen with the tutor eval (evals/tutor-r1.results.md): gpt-6.1-terra at medium effort tutored as well as the
    // larger models, within the noise, for half the price of gpt-6.2-sol.
    preferredModels: ["gpt-6.1-terra", "gpt-6.2-sol", "chat-latest", "gpt-5.5", "gpt-5.4-mini", "gpt-5-mini"],
  },
  {
    id: "google",
    name: "Google Gemini",
    description: "API-nøkkel fra Google AI Studio. Har et gratis nivå.",
    apiKeyUrl: "https://aistudio.google.com/apikey",
    apiKeyPlaceholder: "AIza...",
    preferredModels: ["gemini-flash-latest", "gemini-3.5-flash", "gemini-2.5-flash"],
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    description: "API-nøkkel fra Anthropic Console.",
    apiKeyUrl: "https://console.anthropic.com/settings/keys",
    apiKeyPlaceholder: "sk-ant-...",
    // Chosen with the tutor eval (evals/tutor-r1-claude.results.md): Sonnet 5.5 at medium effort tutored best of the
    // Claude models; Opus wrote longer answers that scored lower, for four times the price.
    preferredModels: ["claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5"],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description:
      "Logg inn, eller bruk en API-nøkkel. Én konto gir Claude, Gemini, GPT og mange andre modeller. Du bestemmer selv beløpsgrensen.",
    oauthLabel: "Logg inn med OpenRouter",
    loginKind: "redirect",
    apiKeyUrl: "https://openrouter.ai/settings/keys",
    apiKeyPlaceholder: "sk-or-...",
    // The tutor evals' choices (evals/tutor-r1*.results.md): gpt-6.1-terra, then claude-sonnet-5.5.
    preferredModels: ["openai/gpt-6.1-terra", "anthropic/claude-sonnet-5.5", "~google/gemini-flash-latest", "~openai/gpt-mini-latest"],
  },
];

/**
 * Local testing goes through the developer's own ChatGPT login from the Codex CLI on this machine, by the owner's
 * rule. Its token works only with pi's openai-codex provider (chatgpt.com), not with the app's openai provider, so
 * that provider exists in development when DEV_CODEX_LOGIN=1. `npm run dev:codex -- <email>` connects a test user.
 */
export function devCodexEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.DEV_CODEX_LOGIN === "1";
}

const DEV_CODEX: ProviderOption = {
  id: "openai-codex",
  name: "ChatGPT via Codex (lokal test)",
  description: "Utviklerens Codex-innlogging på denne maskinen. Finnes bare under utvikling.",
  apiKeyUrl: "",
  apiKeyPlaceholder: "",
  preferredModels: ["gpt-6.1-terra", "gpt-6.2-sol"],
  devOnly: true,
};

export const PROVIDERS: readonly ProviderOption[] = devCodexEnabled() ? [...STUDENT_PROVIDERS, DEV_CODEX] : STUDENT_PROVIDERS;

export function getProviderOption(id: string): ProviderOption | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/**
 * pi normally falls back to ambient credentials (OPENAI_API_KEY in the
 * environment, files in the home directory). On a shared server that would
 * hand the owner's keys to every user, so ambient lookup is disabled: only
 * credentials the user stored themselves are used.
 */
const NO_AMBIENT_AUTH: AuthContext = {
  env: async () => undefined,
  fileExists: async () => false,
};

/** A pi Models collection that resolves credentials for one user. */
export function createUserModels(userId: string): Models {
  const models = createModels({
    credentials: new PgCredentialStore(userId),
    authContext: NO_AMBIENT_AUTH,
  });
  models.setProvider(openaiProvider());
  models.setProvider(googleProvider());
  models.setProvider(anthropicProvider());
  models.setProvider(openrouterProvider());
  if (devCodexEnabled()) models.setProvider(openaiCodexProvider());
  return models;
}

// Specialised variants that make poor tutors (or cost a fortune) are hidden.
const HIDDEN_MODEL_PATTERN =
  /(deep-research|robotics|healthcare|cyber|customtools|codex|-pro\b|audio|realtime|tts|image|embedding|search)/i;

export function isSelectableModel(model: Model<Api>): boolean {
  return model.input.includes("text") && !HIDDEN_MODEL_PATTERN.test(model.id);
}

/** Models the user can pick for a provider, preferred ones first. */
export async function listSelectableModels(
  models: Models,
  provider: ProviderOption
): Promise<Model<Api>[]> {
  const available = (await models.getAvailable(provider.id)).filter(isSelectableModel);
  const rank = (m: Model<Api>) => {
    const i = provider.preferredModels.indexOf(m.id);
    return i === -1 ? provider.preferredModels.length : i;
  };
  return [...available].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export type ConnectedProvider = {
  providerId: ProviderId;
  type: "api_key" | "oauth";
};

export async function listConnectedProviders(userId: string): Promise<ConnectedProvider[]> {
  const rows = await query<{ provider_id: string; credential_type: "api_key" | "oauth" }>(
    "SELECT provider_id, credential_type FROM ai_credentials WHERE user_id = $1",
    [userId]
  );
  return rows
    .filter((r) => getProviderOption(r.provider_id))
    .map((r) => ({ providerId: r.provider_id as ProviderId, type: r.credential_type }));
}

export type ModelPreference = { providerId: string; modelId: string };

export async function getModelPreference(userId: string): Promise<ModelPreference | null> {
  const row = await queryOne<{ provider_id: string; model_id: string }>(
    "SELECT provider_id, model_id FROM ai_preferences WHERE user_id = $1",
    [userId]
  );
  return row ? { providerId: row.provider_id, modelId: row.model_id } : null;
}

export async function setModelPreference(userId: string, pref: ModelPreference) {
  await query(
    `INSERT INTO ai_preferences (user_id, provider_id, model_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE
     SET provider_id = EXCLUDED.provider_id, model_id = EXCLUDED.model_id, updated_at = now()`,
    [userId, pref.providerId, pref.modelId]
  );
}

/**
 * Pick the model for a chat request: the user's saved choice if it is still
 * usable, otherwise the first preferred model of a connected provider.
 * Returns null when the user has not connected any provider.
 */
export async function resolveChatModel(
  userId: string,
  models: Models
): Promise<Model<Api> | null> {
  const connected = await listConnectedProviders(userId);
  if (connected.length === 0) return null;

  const pref = await getModelPreference(userId);
  if (pref && connected.some((c) => c.providerId === pref.providerId)) {
    const available = await models.getAvailable(pref.providerId);
    const model = available.find((m) => m.id === pref.modelId);
    if (model) return model;
  }

  const ordered = pref
    ? [...connected].sort(
        (a, b) =>
          Number(b.providerId === pref.providerId) - Number(a.providerId === pref.providerId)
      )
    : connected;
  for (const { providerId } of ordered) {
    const [first] = await listSelectableModels(models, getProviderOption(providerId)!);
    if (first) return first;
  }
  // The student has connected an account but none of it works. If that is because the stored credentials can't be
  // decrypted (a key change gone wrong), say so instead of returning null, which the caller reads as "not connected"
  // and answers with the demo tutor.
  const broken = await new PgCredentialStore(userId).undecryptable();
  if (broken.length > 0) throw new CredentialsUnreadableError(broken);
  return null;
}

/** The student's stored AI credentials exist but can't be decrypted: a server fault, not a missing connection. */
export class CredentialsUnreadableError extends Error {
  constructor(readonly providerIds: string[]) {
    super(`Stored credentials for ${providerIds.join(", ")} cannot be decrypted`);
    this.name = "CredentialsUnreadableError";
  }
}

/**
 * Stable id for this installation. "Sign in with ChatGPT" registers the app
 * with OpenAI under this id, so it must survive restarts.
 */
export async function getInstallationId(): Promise<string> {
  await query(
    "INSERT INTO app_settings (key, value) VALUES ('installation_id', $1) ON CONFLICT (key) DO NOTHING",
    [randomUUID()]
  );
  const row = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'installation_id'"
  );
  return row!.value;
}
