import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PgCredentialStore } from "@/lib/ai/credential-store";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

import { GET, type AiSettingsResponse } from "./route";

describe.skipIf(!hasDatabase)("GET /api/ai with a connection that can't be read", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns the provider cards, marks the connection for reconnecting, and doesn't fall back to the demo", async () => {
    const oldKey = randomBytes(32).toString("base64");
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
    vi.stubEnv("TUTOR_DEMO", "1");
    const user = await createTestUser();
    session.user = { id: user.id, email: "", name: "" };
    try {
      await new PgCredentialStore(user.id).modify("google", async () => ({ type: "api_key", key: "k" }));
      const ok: AiSettingsResponse = await (await GET(new Request("http://x/api/ai"))).json();
      expect(ok.providers.find((p) => p.id === "google")).toMatchObject({ connection: "api_key", unreadable: false });

      // The key is changed without keeping the old one.
      vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await GET(new Request("http://x/api/ai"));
      expect(res.status).toBe(200);
      const body: AiSettingsResponse = await res.json();
      expect(body.providers.length).toBeGreaterThan(1);
      expect(body.providers.find((p) => p.id === "google")).toMatchObject({ connection: "api_key", unreadable: true, models: [] });
      expect(body.providers.filter((p) => p.unreadable)).toHaveLength(1);
      expect(body.selected).toBeNull();
    } finally {
      await user.cleanup();
    }
  });
});
