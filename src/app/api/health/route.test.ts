import { readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";

const newestOnDisk = readdirSync(path.join(process.cwd(), "db", "migrations"))
  .filter((file) => file.endsWith(".sql"))
  .sort()
  .at(-1)!;

afterEach(() => {
  vi.doUnmock("@/lib/db");
  vi.resetModules();
});

describe("GET /api/health", () => {
  it("answers 503 without details when the database throws", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({ query: async () => Promise.reject(new Error("password for matteo_app")) }));
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe('{"ok":false}');
  });

  it("answers 503 when the newest migration is not applied", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({ query: async () => [] }));
    const { GET } = await import("./route");
    expect((await GET()).status).toBe(503);
  });

  it.skipIf(!hasDatabase)("answers 200 when the newest migration is applied (Postgres)", async () => {
    const registered = await query("SELECT 1 FROM schema_migrations WHERE name = $1", [newestOnDisk]);
    expect(registered).toHaveLength(1);
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true });
  });
});
