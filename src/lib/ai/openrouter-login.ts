import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Credential } from "@earendil-works/pi-ai";
import { query, queryOne } from "@/lib/db";
import { PgCredentialStore } from "./credential-store";
import { decryptJson, encryptJson } from "./crypto";
import type { LoginFailure } from "./login-results";

/**
 * "Logg inn med OpenRouter": OpenRouter's OAuth PKCE flow, which gives the app an API key the student controls (its
 * spending limit, expiry and revocation live on OpenRouter). One OpenRouter account reaches Claude, Gemini and GPT,
 * which is the only sign-in route to Claude and Gemini models: neither Anthropic nor Google lets other apps use a
 * subscription.
 *
 * Unlike "Sign in with ChatGPT", OpenRouter accepts the app's own callback URL, so the browser comes straight back:
 *  1. start: store the PKCE verifier and a state (encrypted) in ai_oauth_logins, and return OpenRouter's URL.
 *  2. The student approves on OpenRouter, which redirects to /api/ai/openrouter/callback?code=...&state=...
 *  3. complete: the callback, in the student's own session, checks the state against that student's pending login,
 *     claims it once, exchanges the code for the key and stores it the way pi's own OpenRouter login does.
 */

const PROVIDER_ID = "openrouter";
const AUTHORIZE_URL = "https://openrouter.ai/auth";
const KEY_URL = "https://openrouter.ai/api/v1/auth/keys";
export const CALLBACK_PATH = "/api/ai/openrouter/callback";
const KEY_LABEL = "Mattelæreren";
/** Spending limit (USD) suggested on OpenRouter's page; the student can change it there. */
const SUGGESTED_LIMIT_USD = "5";
const LOGIN_TTL_MS = 10 * 60 * 1000;

type LoginSecret = { verifier: string; state: string };

/** A sign-in that can't be completed, with the reason the settings page shows. */
export class OpenRouterLoginError extends Error {
  constructor(readonly reason: LoginFailure) {
    super(`OpenRouter login failed: ${reason}`);
  }
}

const randomValue = () => randomBytes(32).toString("base64url");
const aad = (userId: string, loginId: string) => `ai_oauth_logins:${userId}:${loginId}`;

function callbackUrl(): string {
  const base = process.env.BETTER_AUTH_URL;
  if (!base) throw new Error("BETTER_AUTH_URL is not set; OpenRouter needs the app's public address to return to.");
  return new URL(CALLBACK_PATH, base).toString();
}

export async function startOpenRouterLogin(userId: string): Promise<{ id: string; authUrl: string; expiresAt: string }> {
  const verifier = randomValue();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomValue();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + LOGIN_TTL_MS);

  await query("DELETE FROM ai_oauth_logins WHERE expires_at < now()");
  // One pending login per user: a new attempt replaces the previous one, whatever its provider.
  await query(
    `INSERT INTO ai_oauth_logins (id, user_id, provider_id, ciphertext, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE
     SET id = EXCLUDED.id,
         provider_id = EXCLUDED.provider_id,
         ciphertext = EXCLUDED.ciphertext,
         created_at = now(),
         expires_at = EXCLUDED.expires_at`,
    [id, userId, PROVIDER_ID, encryptJson({ verifier, state } satisfies LoginSecret, aad(userId, id)), expiresAt]
  );

  const authUrl = new URL(AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    callback_url: callbackUrl(),
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    key_label: KEY_LABEL,
    limit: SUGGESTED_LIMIT_USD,
  }).toString();
  return { id, authUrl: authUrl.toString(), expiresAt: expiresAt.toISOString() };
}

const sameState = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Finish the signed-in user's pending OpenRouter login with what OpenRouter sent back. */
export async function completeOpenRouterLogin(
  userId: string,
  params: { code?: string | null; state?: string | null; error?: string | null }
): Promise<void> {
  const row = await queryOne<{ id: string; ciphertext: string; expired: boolean }>(
    `SELECT id, ciphertext, expires_at < now() AS expired
     FROM ai_oauth_logins WHERE user_id = $1 AND provider_id = $2`,
    [userId, PROVIDER_ID]
  );
  if (!row) throw new OpenRouterLoginError("annen-okt");
  const drop = () => query("DELETE FROM ai_oauth_logins WHERE id = $1 AND user_id = $2", [row.id, userId]);
  if (row.expired) {
    await drop();
    throw new OpenRouterLoginError("utlopt");
  }

  let secret: LoginSecret;
  try {
    secret = decryptJson<LoginSecret>(row.ciphertext, aad(userId, row.id));
  } catch {
    await drop();
    throw new OpenRouterLoginError("annen-okt");
  }
  // A denial carries no state; it only ends this user's pending login.
  if (params.error || !params.code) {
    await drop();
    throw new OpenRouterLoginError("avbrutt");
  }
  if (!params.state || !sameState(params.state, secret.state)) throw new OpenRouterLoginError("annen-okt");

  // Claim the login atomically: a reloaded callback can't redeem the code twice.
  const claimed = await queryOne("DELETE FROM ai_oauth_logins WHERE id = $1 AND user_id = $2 RETURNING id", [row.id, userId]);
  if (!claimed) throw new OpenRouterLoginError("annen-okt");

  const key = await exchangeCode(params.code, secret.verifier);
  // The shape pi's own OpenRouter login stores: the key never expires and has nothing to refresh.
  const credential: Credential = { type: "oauth", access: key, refresh: "", expires: Number.MAX_SAFE_INTEGER };
  await new PgCredentialStore(userId).modify(PROVIDER_ID, async () => credential);
}

async function exchangeCode(code: string, verifier: string): Promise<string> {
  try {
    const res = await fetch(KEY_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`key request failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const body = (await res.json()) as { key?: unknown };
    if (typeof body.key !== "string" || !body.key) throw new Error("the response carries no key");
    return body.key;
  } catch (error) {
    console.error("[openrouter-login] code exchange failed:", error instanceof Error ? error.message : error);
    throw new OpenRouterLoginError("avvist");
  }
}
