import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PgCredentialStore } from "@/lib/ai/credential-store";
import { DEMO_DAILY_LIMIT } from "@/lib/ai/demo";
import { windowStart } from "@/lib/rate-limit";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

// The shared cap's row belongs to every test (and student) on the database, so it is neither read nor written here;
// src/lib/ai/demo.test.ts tests the reading of it.
const shared = vi.hoisted(() => ({ usedUp: false }));
vi.mock("@/lib/ai/demo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/demo")>()),
  demoUsedUpForEveryone: async () => shared.usedUp,
}));

import { GET, type DemoResponse } from "./route";

async function demoFor(userId: string): Promise<DemoResponse["demo"]> {
  session.user = { id: userId, email: "", name: "" };
  const body: DemoResponse = await (await GET(new Request("http://x/api/demo"))).json();
  return body.demo;
}

describe.skipIf(!hasDatabase)("GET /api/demo", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    shared.usedUp = false;
  });

  it("counts only the signed-in student's answers, and nothing for a student with an account of their own", async () => {
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    const alice = await createTestUser();
    const bob = await createTestUser();
    const full = { remaining: DEMO_DAILY_LIMIT, dailyLimit: DEMO_DAILY_LIMIT, usedUp: false };
    try {
      await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, to_timestamp($2 / 1000.0), 2)", [
        `demo:${alice.id}`,
        windowStart(Date.now(), 24 * 60 * 60 * 1000),
      ]);
      expect(await demoFor(alice.id)).toEqual({ ...full, remaining: DEMO_DAILY_LIMIT - 2 });
      expect(await demoFor(bob.id)).toEqual(full);

      shared.usedUp = true;
      expect(await demoFor(bob.id)).toEqual({ ...full, usedUp: true });

      await new PgCredentialStore(bob.id).modify("google", async () => ({ type: "api_key", key: "k" }));
      expect(await demoFor(bob.id)).toBeNull();

      vi.stubEnv("TUTOR_DEMO", "");
      expect(await demoFor(alice.id)).toBeNull();
    } finally {
      await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`demo:${alice.id}`, `demo:${bob.id}`]]);
      await alice.cleanup();
      await bob.cleanup();
    }
  });
});
