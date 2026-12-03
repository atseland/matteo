import { randomBytes } from "node:crypto";
import type { Credential } from "@earendil-works/pi-ai";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import { PgCredentialStore, rotateCredentials } from "./credential-store";
import { createUserModels, CredentialsUnreadableError, resolveChatModel } from "./providers";

describe.skipIf(!hasDatabase)("PgCredentialStore (Postgres)", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let other: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    user = await createTestUser();
    other = await createTestUser();
  });

  afterAll(async () => {
    await user.cleanup();
    await other.cleanup();
  });

  it("stores credentials encrypted and reads them back", async () => {
    const store = new PgCredentialStore(user.id);
    await store.modify("google", async () => ({ type: "api_key", key: "AIza-secret-key" }));

    const [row] = await query<{ ciphertext: string }>(
      "SELECT ciphertext FROM ai_credentials WHERE user_id = $1",
      [user.id]
    );
    expect(row.ciphertext).not.toContain("AIza");
    expect(await store.read("google")).toEqual({ type: "api_key", key: "AIza-secret-key" });
    expect(await store.list()).toEqual([{ providerId: "google", type: "api_key" }]);
  });

  it("keeps users apart", async () => {
    await new PgCredentialStore(user.id).modify("anthropic", async () => ({
      type: "api_key",
      key: "sk-ant-user",
    }));
    expect(await new PgCredentialStore(other.id).read("anthropic")).toBeUndefined();
  });

  it("serializes concurrent modifications (no lost OAuth refresh)", async () => {
    const store = new PgCredentialStore(user.id);
    await store.modify("openai", async () => ({ type: "oauth", access: "a0", refresh: "r", expires: 0 }));

    // Each writer bumps a counter; without the lock some increments would be lost.
    const bump = () =>
      store.modify("openai", async (current) => {
        const c = current as Extract<Credential, { type: "oauth" }>;
        await new Promise((r) => setTimeout(r, 5));
        return { ...c, expires: c.expires + 1 };
      });
    await Promise.all(Array.from({ length: 8 }, bump));

    const final = (await store.read("openai")) as Extract<Credential, { type: "oauth" }>;
    expect(final.expires).toBe(8);
  });

  it("leaves the credential unchanged when modify returns undefined", async () => {
    const store = new PgCredentialStore(user.id);
    const before = await store.read("google");
    expect(await store.modify("google", async () => undefined)).toEqual(before);
  });

  it("deletes credentials", async () => {
    const store = new PgCredentialStore(user.id);
    await store.delete("google");
    expect(await store.read("google")).toBeUndefined();
  });

  describe("rotating the encryption key", () => {
    const original = process.env.CREDENTIALS_ENCRYPTION_KEY;
    const oldKey = randomBytes(32).toString("base64");
    const newKey = randomBytes(32).toString("base64");
    let a: Awaited<ReturnType<typeof createTestUser>>;
    let b: Awaited<ReturnType<typeof createTestUser>>;

    beforeAll(async () => {
      a = await createTestUser();
      b = await createTestUser();
    });
    afterAll(async () => {
      await a.cleanup();
      await b.cleanup();
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      process.env.CREDENTIALS_ENCRYPTION_KEY = original;
    });

    const ciphertextOf = async (userId: string, providerId: string) =>
      (await query<{ ciphertext: string }>("SELECT ciphertext FROM ai_credentials WHERE user_id = $1 AND provider_id = $2", [userId, providerId]))[0].ciphertext;

    it("re-encrypts every row to the current key, keeping the binding, and reports the count", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
      await new PgCredentialStore(a.id).modify("google", async () => ({ type: "api_key", key: "k-a" }));
      await new PgCredentialStore(a.id).modify("anthropic", async () => ({ type: "api_key", key: "k-a2" }));
      await new PgCredentialStore(b.id).modify("google", async () => ({ type: "api_key", key: "k-b" }));
      const before = await ciphertextOf(a.id, "google");

      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", `${oldKey},${original}`);
      const result = await rotateCredentials();
      expect(result.rotated).toBeGreaterThanOrEqual(3);
      expect(result.total).toBe(result.rotated + result.alreadyCurrent);
      expect(await ciphertextOf(a.id, "google")).not.toBe(before);

      // Readable with the new key alone, still bound to its own user and provider.
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "");
      expect(await new PgCredentialStore(a.id).read("google")).toEqual({ type: "api_key", key: "k-a" });
      expect(await new PgCredentialStore(b.id).read("google")).toEqual({ type: "api_key", key: "k-b" });
      expect(await new PgCredentialStore(a.id).undecryptable()).toEqual([]);
      // A second run has nothing to do.
      expect(await rotateCredentials()).toMatchObject({ rotated: 0 });
    });

    it("changes nothing when a row can't be read with the configured keys", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
      await new PgCredentialStore(a.id).modify("openai", async () => ({ type: "api_key", key: "k-old" }));
      const before = await ciphertextOf(a.id, "openai");
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "");
      await expect(rotateCredentials()).rejects.toThrow(/nothing was changed/);
      expect(await ciphertextOf(a.id, "openai")).toBe(before);
    });

    it("does not answer with the demo when the stored credentials can't be decrypted", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
      const user = await createTestUser();
      try {
        // Never connected: no model, and no error.
        expect(await resolveChatModel(user.id, createUserModels(user.id))).toBeNull();
        await new PgCredentialStore(user.id).modify("google", async () => ({ type: "api_key", key: "k" }));
        expect(await resolveChatModel(user.id, createUserModels(user.id))).not.toBeNull();
        // The key is changed without keeping the old one.
        vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
        vi.spyOn(console, "error").mockImplementation(() => {});
        await expect(resolveChatModel(user.id, createUserModels(user.id))).rejects.toBeInstanceOf(CredentialsUnreadableError);
        // With the old key kept as previous, it works again.
        vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", oldKey);
        expect(await resolveChatModel(user.id, createUserModels(user.id))).not.toBeNull();
      } finally {
        vi.restoreAllMocks();
        await user.cleanup();
      }
    });
  });
});
