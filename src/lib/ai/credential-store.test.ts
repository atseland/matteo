import { randomBytes } from "node:crypto";
import type { Credential } from "@earendil-works/pi-ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import { PgCredentialStore } from "./credential-store";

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
});
