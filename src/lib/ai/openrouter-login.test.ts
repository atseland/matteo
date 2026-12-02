import { createHash, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import { PgCredentialStore } from "./credential-store";
import { completeOpenRouterLogin, startOpenRouterLogin } from "./openrouter-login";
import { createUserModels } from "./providers";

function mockKeyEndpoint(key = "sk-or-v1-test") {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ key }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const paramsOf = (authUrl: string) => new URL(authUrl).searchParams;

describe.skipIf(!hasDatabase)("OpenRouter login (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterEach(() => vi.unstubAllGlobals());

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("asks OpenRouter for a labelled key with a suggested limit, returning to the app", async () => {
    const params = paramsOf((await startOpenRouterLogin(alice.id)).authUrl);
    expect(params.get("callback_url")).toBe(new URL("/api/ai/openrouter/callback", process.env.BETTER_AUTH_URL).toString());
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("key_label")).toBe("Mattelæreren");
    expect(params.get("limit")).toBe("5");
    expect(params.get("state")).toBeTruthy();
  });

  it("stores the key as pi's OpenRouter login, once, with the verifier that matches the challenge", async () => {
    const params = paramsOf((await startOpenRouterLogin(alice.id)).authUrl);
    const fetchMock = mockKeyEndpoint();

    await completeOpenRouterLogin(alice.id, { code: "code-1", state: params.get("state") });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.code).toBe("code-1");
    expect(createHash("sha256").update(body.code_verifier).digest("base64url")).toBe(params.get("code_challenge"));
    expect(await new PgCredentialStore(alice.id).read("openrouter")).toMatchObject({ type: "oauth", access: "sk-or-v1-test" });
    expect((await createUserModels(alice.id).getAvailable("openrouter")).length).toBeGreaterThan(0);

    // A reloaded callback can't redeem the code again.
    await expect(completeOpenRouterLogin(alice.id, { code: "code-1", state: params.get("state") })).rejects.toMatchObject({
      reason: "annen-okt",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    await new PgCredentialStore(alice.id).delete("openrouter");
  });

  it("doesn't let one user finish another's login, nor accept a different state", async () => {
    const params = paramsOf((await startOpenRouterLogin(alice.id)).authUrl);
    const fetchMock = mockKeyEndpoint();

    // Bob's session with Alice's code and state: Bob has no pending login.
    await expect(completeOpenRouterLogin(bob.id, { code: "c", state: params.get("state") })).rejects.toMatchObject({
      reason: "annen-okt",
    });
    // Alice's session with a state from somewhere else (a link someone sent her).
    await expect(completeOpenRouterLogin(alice.id, { code: "c", state: "forged" })).rejects.toMatchObject({ reason: "annen-okt" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await new PgCredentialStore(bob.id).read("openrouter")).toBeUndefined();

    // Her own login still works afterwards.
    await completeOpenRouterLogin(alice.id, { code: "c", state: params.get("state") });
    expect(fetchMock).toHaveBeenCalledOnce();
    await new PgCredentialStore(alice.id).delete("openrouter");
  });

  it("ends the login when the student declines, and when it has expired", async () => {
    await startOpenRouterLogin(alice.id);
    await expect(completeOpenRouterLogin(alice.id, { error: "access_denied" })).rejects.toMatchObject({ reason: "avbrutt" });
    expect(await query("SELECT 1 FROM ai_oauth_logins WHERE user_id = $1", [alice.id])).toHaveLength(0);

    const params = paramsOf((await startOpenRouterLogin(alice.id)).authUrl);
    await query("UPDATE ai_oauth_logins SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [alice.id]);
    await expect(completeOpenRouterLogin(alice.id, { code: "c", state: params.get("state") })).rejects.toMatchObject({
      reason: "utlopt",
    });
  });

  it("reports a key exchange OpenRouter refuses", async () => {
    const params = paramsOf((await startOpenRouterLogin(alice.id)).authUrl);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Invalid code or code_verifier", { status: 403 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(completeOpenRouterLogin(alice.id, { code: "c", state: params.get("state") })).rejects.toMatchObject({
      reason: "avvist",
    });
    expect(await new PgCredentialStore(alice.id).read("openrouter")).toBeUndefined();
  });
});
