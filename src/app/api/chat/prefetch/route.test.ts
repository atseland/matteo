import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: null as { id: string; email: string; name: string } | null }));
vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>();
  return {
    ...actual,
    requireUser: async () => (session.user ? { user: session.user } : { response: actual.jsonError(401, "Du må logge inn.") }),
  };
});
const prefetch = vi.hoisted(() => vi.fn(async () => [0.1]));
vi.mock("@/lib/rag/query-embeddings", () => ({ queryEmbeddings: () => ({ prefetch }) }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => {} }));

import { POST } from "./route";

const draft = (text: unknown) => POST(new Request("http://app.test/api/chat/prefetch", { method: "POST", body: JSON.stringify({ text }) }));

describe("POST /api/chat/prefetch", () => {
  beforeEach(() => {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("OPPER_API_KEY", "test-key");
    prefetch.mockClear();
    session.user = null;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("needs a session, and the board v2", async () => {
    expect((await draft("Hva er kjerneregelen?")).status).toBe(401);
    session.user = { id: "u", email: "", name: "" };
    vi.stubEnv("TAVLE_V2", "");
    expect((await draft("Hva er kjerneregelen?")).status).toBe(404);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("ignores a draft too short, or not text, without a call", async () => {
    session.user = { id: "u", email: "", name: "" };
    expect((await draft("ln x")).status).toBe(204);
    expect((await draft(42)).status).toBe(400);
    expect(prefetch).not.toHaveBeenCalled();
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat/prefetch (Postgres)", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  beforeEach(() => {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("OPPER_API_KEY", "test-key");
    prefetch.mockClear();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = $1", [`prefetch:${user.id}`]);
      await user.cleanup();
    }
  });

  it("fetches the draft for the session user only, the text as the chat route reads it", async () => {
    const alice = await createTestUser();
    users.push(alice);
    session.user = { id: alice.id, email: "", name: "" };
    expect((await draft("  Hva er kjerneregelen?\u0000 ")).status).toBe(204);
    expect(prefetch).toHaveBeenCalledExactlyOnceWith(alice.id, "Hva er kjerneregelen?");
  });

  it("limits each student's drafts per minute, and one student's limit doesn't reach another", async () => {
    const alice = await createTestUser();
    const bob = await createTestUser();
    users.push(alice, bob);
    session.user = { id: alice.id, email: "", name: "" };
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await draft(`Hva er kjerneregelen ${i}?`)).status);
    expect(statuses.slice(0, 20).every((s) => s === 204)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect(prefetch).toHaveBeenCalledTimes(20);
    session.user = { id: bob.id, email: "", name: "" };
    expect((await draft("Hva er kjerneregelen?")).status).toBe(204);
    expect(prefetch).toHaveBeenLastCalledWith(bob.id, "Hva er kjerneregelen?");
  });
});
