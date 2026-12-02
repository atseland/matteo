import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Credential } from "@earendil-works/pi-ai";
import { query, queryOne } from "@/lib/db";
import { PgCredentialStore } from "./credential-store";
import { decryptJson, encryptJson } from "./crypto";
import { getInstallationId } from "./providers";

/**
 * "Sign in with ChatGPT" for a web app.
 *
 * pi's own login (`models.login`) was built for terminals: it starts a
 * callback server on 127.0.0.1:1455 and keeps the PKCE verifier in memory.
 * On a server that callback can never be reached (OpenAI redirects the
 * *user's* browser to their own 127.0.0.1), and the fixed port means only one
 * login at a time per process.
 *
 * So the app runs the same OAuth flow itself, paste-only:
 *  1. start: create a PKCE verifier and state, store them encrypted in
 *     Postgres, and return OpenAI's authorization URL.
 *  2. The user signs in; their browser ends on a page that doesn't load,
 *     http://127.0.0.1:1455/auth/callback?code=...&state=...&client_id=...
 *  3. complete: the user pastes that URL. The login row is claimed once,
 *     the code is exchanged for tokens, and the credential is stored through
 *     the user's PgCredentialStore in the exact shape pi's OpenAI provider
 *     expects, so pi keeps refreshing the token as before.
 *
 * Nothing lives in process memory and no port is bound, so any number of
 * users can sign in at once, on any number of server instances.
 *
 * The constants mirror pi-ai's dist/auth/oauth/openai-chatgpt.js (v1.7);
 * the redirect URI is the one registered for this public client, so it can't
 * point at the app itself.
 */

const PROVIDER_ID = "openai";
const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const RESOURCE = "https://api.openai.com/v1";
export const REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
// OpenAI registers a new client per login and returns its id in the callback.
const DYNAMIC_CLIENT_ID = "dynamic_agent_client";
const DIRECT_TOKEN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPE = `openid profile email offline_access resource.invoke ${DIRECT_TOKEN_SCOPE}`;
// Same margin as pi: refresh well before the real expiry.
const EXPIRY_MARGIN_MS = 3 * 60 * 1000;
const AGENT_NAME = "Mattelæreren";

export const LOGIN_TTL_MS = 10 * 60 * 1000;

type OAuthCredential = Extract<Credential, { type: "oauth" }>;
type LoginSecret = { verifier: string; state: string };

/** A failure with a Norwegian message that is safe to show the user. */
export class LoginError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 410 | 502 = 400
  ) {
    super(message);
  }
}

const NOT_FOUND = "Innloggingen finnes ikke lenger. Start på nytt.";
const PASTE_WHOLE_URL = `Lim inn hele adressen fra adressefeltet. Den starter med ${REDIRECT_URI}.`;

const randomValue = () => randomBytes(32).toString("base64url");
const aad = (userId: string, loginId: string) => `ai_oauth_logins:${userId}:${loginId}`;

export type StartedLogin = { id: string; authUrl: string; expiresAt: string };

export async function startChatGPTLogin(userId: string): Promise<StartedLogin> {
  const hostId = `urn:uuid:${(await getInstallationId()).toLowerCase()}`;
  const verifier = randomValue();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomValue();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + LOGIN_TTL_MS);

  await query("DELETE FROM ai_oauth_logins WHERE expires_at < now()");
  // One pending login per user: a new attempt replaces the previous one.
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
    client_id: DYNAMIC_CLIENT_ID,
    agent_name_hint: AGENT_NAME,
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    resource: RESOURCE,
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    nonce: randomValue(),
  }).toString();

  return { id, authUrl: authUrl.toString(), expiresAt: expiresAt.toISOString() };
}

/** Validate the pasted redirect URL against the login's state. */
export function parseCallbackUrl(input: string, expectedState: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new LoginError(PASTE_WHOLE_URL);
  }
  const expected = new URL(REDIRECT_URI);
  if (url.origin !== expected.origin || url.pathname !== expected.pathname) {
    throw new LoginError(PASTE_WHOLE_URL);
  }
  if (url.searchParams.get("error")) {
    throw new LoginError("ChatGPT-innloggingen ble avbrutt eller avvist. Start på nytt.");
  }
  if (url.searchParams.get("state") !== expectedState) {
    throw new LoginError(
      "Adressen hører til en annen innlogging. Start på nytt og lim inn adressen du får da."
    );
  }
  const code = url.searchParams.get("code");
  const clientId = url.searchParams.get("client_id")?.trim();
  if (!code || !clientId) {
    throw new LoginError("Adressen mangler innloggingskoden. Kopier hele adressen.");
  }
  return { code, clientId };
}

async function exchangeCode(code: string, clientId: string, verifier: string): Promise<OAuthCredential> {
  let token: Record<string, unknown>;
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`token request failed (${res.status}): ${await res.text().catch(() => "")}`);
    }
    token = await res.json();
  } catch (error) {
    console.error("[chatgpt-login] code exchange failed:", error);
    throw new LoginError("ChatGPT godtok ikke innloggingen. Start på nytt.", 502);
  }

  const { access_token, refresh_token, scope, expires_in, id_token } = token;
  const valid =
    typeof access_token === "string" && access_token.length > 0 &&
    typeof refresh_token === "string" && refresh_token.length > 0 &&
    typeof id_token === "string" && id_token.length > 0 &&
    typeof scope === "string" &&
    typeof expires_in === "number" && Number.isFinite(expires_in) && expires_in > 0;
  if (!valid) {
    console.error("[chatgpt-login] unexpected token response fields:", Object.keys(token));
    throw new LoginError("ChatGPT svarte med noe uventet. Start på nytt.", 502);
  }

  const scopes = scope.trim().split(/\s+/).filter(Boolean);
  if (!scopes.includes(DIRECT_TOKEN_SCOPE)) {
    throw new LoginError(
      "ChatGPT-kontoen ga ikke tilgang til modellene. Det krever ChatGPT Plus eller Pro.",
      502
    );
  }

  return {
    type: "oauth",
    access: access_token,
    refresh: refresh_token,
    expires: Date.now() + expires_in * 1000 - EXPIRY_MARGIN_MS,
    clientId,
    scopes,
  };
}

/** Finish a login with the redirect URL the user pasted. Throws LoginError. */
export async function completeChatGPTLogin(
  userId: string,
  loginId: string,
  pastedUrl: string
): Promise<void> {
  const row = await queryOne<{ ciphertext: string; expired: boolean }>(
    `SELECT ciphertext, expires_at < now() AS expired
     FROM ai_oauth_logins WHERE id = $1 AND user_id = $2 AND provider_id = $3`,
    [loginId, userId, PROVIDER_ID]
  );
  if (!row) throw new LoginError(NOT_FOUND, 404);
  if (row.expired) {
    await cancelChatGPTLogin(userId, loginId);
    throw new LoginError("Innloggingen tok for lang tid. Start på nytt.", 410);
  }

  let secret: LoginSecret;
  try {
    secret = decryptJson<LoginSecret>(row.ciphertext, aad(userId, loginId));
  } catch {
    throw new LoginError(NOT_FOUND, 404);
  }

  // A bad paste leaves the login in place, so the user can try again.
  const { code, clientId } = parseCallbackUrl(pastedUrl, secret.state);

  // Claim the login atomically: a double submit can't redeem the code twice.
  const claimed = await queryOne(
    "DELETE FROM ai_oauth_logins WHERE id = $1 AND user_id = $2 RETURNING id",
    [loginId, userId]
  );
  if (!claimed) throw new LoginError(NOT_FOUND, 404);

  const credential = await exchangeCode(code, clientId, secret.verifier);
  await new PgCredentialStore(userId).modify(PROVIDER_ID, async () => credential);
}

export async function cancelChatGPTLogin(userId: string, loginId: string): Promise<void> {
  await query("DELETE FROM ai_oauth_logins WHERE id = $1 AND user_id = $2", [loginId, userId]);
}
