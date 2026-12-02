import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import {
  cancelChatGPTLogin,
  completeChatGPTLogin,
  LoginError,
  parseCallbackUrl,
  REDIRECT_URI,
  startChatGPTLogin,
} from "./chatgpt-login";
import { PgCredentialStore } from "./credential-store";
import { createUserModels } from "./providers";

function callbackFor(authUrl: string, overrides: Record<string, string> = {}) {
  const state = new URL(authUrl).searchParams.get("state")!;
  const url = new URL(REDIRECT_URI);
  url.search = new URLSearchParams({
    code: "auth-code",
    state,
    client_id: "issued-client",
    ...overrides,
  }).toString();
  return url.toString();
}

function mockTokenEndpoint(body: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async () =>
    Response.json({
      access_token: "access-1",
      refresh_token: "refresh-1",
      id_token: "id-1",
      scope: "openid offline_access chatgpt.tokens.use.direct",
      expires_in: 3600,
      ...body,
    })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("parseCallbackUrl", () => {
  const ok = `${REDIRECT_URI}?code=c&state=s&client_id=x`;

  it("accepts the redirect URL with the matching state", () => {
    expect(parseCallbackUrl(` ${ok} `, "s")).toEqual({ code: "c", clientId: "x" });
  });

  it.each([
    ["not a url", "s"],
    ["https://evil.example/auth/callback?code=c&state=s&client_id=x", "s"],
    [ok, "other-state"],
    [`${REDIRECT_URI}?state=s&client_id=x`, "s"],
    [`${REDIRECT_URI}?error=access_denied&state=s`, "s"],
  ])("rejects %s", (input, state) => {
    expect(() => parseCallbackUrl(input, state)).toThrow(LoginError);
  });
});

describe.skipIf(!hasDatabase)("ChatGPT login (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterEach(() => vi.unstubAllGlobals());

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("lets several users sign in at the same time", async () => {
    const [a, b] = await Promise.all([startChatGPTLogin(alice.id), startChatGPTLogin(bob.id)]);
    expect(new URL(a.authUrl).searchParams.get("code_challenge_method")).toBe("S256");

    const fetchMock = mockTokenEndpoint();
    await Promise.all([
      completeChatGPTLogin(alice.id, a.id, callbackFor(a.authUrl)),
      completeChatGPTLogin(bob.id, b.id, callbackFor(b.authUrl)),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const credential = await new PgCredentialStore(alice.id).read("openai");
    expect(credential).toMatchObject({
      type: "oauth",
      access: "access-1",
      refresh: "refresh-1",
      clientId: "issued-client",
    });
    expect(await new PgCredentialStore(bob.id).read("openai")).toMatchObject({ type: "oauth" });

    // pi's OpenAI provider accepts the stored credential as a ChatGPT login.
    const models = await createUserModels(alice.id).getAvailable("openai");
    expect(models.length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2); // no refresh needed yet

    // Each login is single-use.
    await expect(completeChatGPTLogin(alice.id, a.id, callbackFor(a.authUrl))).rejects.toMatchObject({
      status: 404,
    });
  });

  it("keeps the login after a bad paste, and rejects other users", async () => {
    const login = await startChatGPTLogin(alice.id);
    const fetchMock = mockTokenEndpoint();

    await expect(completeChatGPTLogin(alice.id, login.id, "http://127.0.0.1:1455/nope")).rejects.toMatchObject({
      status: 400,
    });
    await expect(completeChatGPTLogin(bob.id, login.id, callbackFor(login.authUrl))).rejects.toMatchObject({
      status: 404,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await completeChatGPTLogin(alice.id, login.id, callbackFor(login.authUrl));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("replaces a user's earlier pending login", async () => {
    const first = await startChatGPTLogin(alice.id);
    const second = await startChatGPTLogin(alice.id);
    mockTokenEndpoint();

    await expect(completeChatGPTLogin(alice.id, first.id, callbackFor(first.authUrl))).rejects.toMatchObject({
      status: 404,
    });
    await cancelChatGPTLogin(alice.id, second.id);
    const rows = await query("SELECT 1 FROM ai_oauth_logins WHERE user_id = $1", [alice.id]);
    expect(rows).toHaveLength(0);
  });

  it("rejects expired logins", async () => {
    const login = await startChatGPTLogin(alice.id);
    await query("UPDATE ai_oauth_logins SET expires_at = now() - interval '1 second' WHERE id = $1", [login.id]);

    await expect(completeChatGPTLogin(alice.id, login.id, callbackFor(login.authUrl))).rejects.toMatchObject({
      status: 410,
    });
  });

  it("requires the scope that lets the token reach the API", async () => {
    const login = await startChatGPTLogin(bob.id);
    mockTokenEndpoint({ scope: "openid offline_access" });

    await expect(completeChatGPTLogin(bob.id, login.id, callbackFor(login.authUrl))).rejects.toMatchObject({
      status: 502,
    });
  });
});
