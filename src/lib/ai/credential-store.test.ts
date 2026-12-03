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
    let outsider: Awaited<ReturnType<typeof createTestUser>>;

    beforeAll(async () => {
      a = await createTestUser();
      b = await createTestUser();
      outsider = await createTestUser();
    });
    afterAll(async () => {
      await a.cleanup();
      await b.cleanup();
      await outsider.cleanup();
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      process.env.CREDENTIALS_ENCRYPTION_KEY = original;
    });

    const ciphertextOf = async (userId: string, providerId: string) =>
      (await query<{ ciphertext: string }>("SELECT ciphertext FROM ai_credentials WHERE user_id = $1 AND provider_id = $2", [userId, providerId]))[0].ciphertext;

    it("re-encrypts the chosen users' rows to the current key and format, keeping the binding, and reports the count", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
      await new PgCredentialStore(a.id).modify("google", async () => ({ type: "api_key", key: "k-a" }));
      await new PgCredentialStore(a.id).modify("anthropic", async () => ({ type: "api_key", key: "k-a2" }));
      await new PgCredentialStore(b.id).modify("google", async () => ({ type: "api_key", key: "k-b" }));
      const before = await ciphertextOf(a.id, "google");
      // A row of someone else, which the rotation must leave alone.
      await new PgCredentialStore(outsider.id).modify("google", async () => ({ type: "api_key", key: "k-out" }));
      const outsiderBefore = await ciphertextOf(outsider.id, "google");

      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", oldKey);
      vi.stubEnv("CREDENTIALS_FORMAT", "v2");
      const result = await rotateCredentials({ userIds: [a.id, b.id] });
      expect(result).toEqual({ total: 3, rotated: 3, alreadyCurrent: 0 });
      expect(await ciphertextOf(a.id, "google")).not.toBe(before);
      expect((await ciphertextOf(a.id, "google")).startsWith("v2.")).toBe(true);
      expect(await ciphertextOf(outsider.id, "google")).toBe(outsiderBefore);

      // Readable with the new key alone, still bound to its own user and provider.
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "");
      expect(await new PgCredentialStore(a.id).read("google")).toEqual({ type: "api_key", key: "k-a" });
      expect(await new PgCredentialStore(b.id).read("google")).toEqual({ type: "api_key", key: "k-b" });
      expect(await new PgCredentialStore(a.id).undecryptable()).toEqual([]);
      // A second run has nothing to rewrite.
      expect(await rotateCredentials({ userIds: [a.id, b.id] })).toEqual({ total: 3, rotated: 0, alreadyCurrent: 3 });
    });

    it("writes the app's format: v1 rows on the current key stay v1 by default", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      await new PgCredentialStore(b.id).modify("openai", async () => ({ type: "api_key", key: "k-b2" }));
      expect((await ciphertextOf(b.id, "openai")).startsWith("v1.")).toBe(true);
      const openaiBefore = await ciphertextOf(b.id, "openai");
      // The google row was written as v2 by the test above, so it is brought to the app's format; openai is left alone.
      expect(await rotateCredentials({ userIds: [b.id] })).toMatchObject({ total: 2, rotated: 1 });
      expect(await ciphertextOf(b.id, "openai")).toBe(openaiBefore);
    });

    it("authenticates every row, also those already on the current key, before reporting done", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      vi.stubEnv("CREDENTIALS_FORMAT", "v2");
      await new PgCredentialStore(a.id).modify("openrouter", async () => ({ type: "api_key", key: "k-a3" }));
      const ciphertext = await ciphertextOf(a.id, "openrouter");
      // Same key id and format, but damaged.
      const [version, id, iv, tag, data] = ciphertext.split(".");
      const damaged = Buffer.from(data, "base64url");
      damaged[0] ^= 1;
      await query("UPDATE ai_credentials SET ciphertext = $3 WHERE user_id = $1 AND provider_id = $2", [
        a.id,
        "openrouter",
        [version, id, iv, tag, damaged.toString("base64url")].join("."),
      ]);
      await expect(rotateCredentials({ userIds: [a.id] })).rejects.toThrow(/nothing was changed/);
      await query("DELETE FROM ai_credentials WHERE user_id = $1 AND provider_id = 'openrouter'", [a.id]);
    });

    it("validates the key configuration before touching anything", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "not-a-key");
      await expect(rotateCredentials({ userIds: [a.id] })).rejects.toThrow(/CREDENTIALS_ENCRYPTION_KEY_PREVIOUS/);
    });

    it("changes nothing when a row can't be read with the configured keys", async () => {
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
      await new PgCredentialStore(a.id).modify("openai", async () => ({ type: "api_key", key: "k-old" }));
      const before = await ciphertextOf(a.id, "openai");
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "");
      await expect(rotateCredentials({ userIds: [a.id, b.id] })).rejects.toThrow(/nothing was changed/);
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
