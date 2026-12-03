import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

// The proxy only asks the auth server on the login pages; the paths here never reach it.
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));

const visit = (path: string, cookie?: string) => proxy(new NextRequest(`http://matteo.test${path}`, { headers: cookie ? { cookie } : {} }));

afterEach(() => vi.unstubAllEnvs());

describe("the development pages", () => {
  it.each(["/dev", "/dev/tavla", "/dev/tavla?e=e1"])("are a 404 in production, signed in or not: %s", async (path) => {
    vi.stubEnv("NODE_ENV", "production");
    for (const cookie of [undefined, "better-auth.session_token=x"]) {
      const res = await visit(path, cookie);
      expect(res.status).toBe(404);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("are reached like any other page in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await visit("/dev/tavla", "better-auth.session_token=x")).status).toBe(200);
    expect((await visit("/dev/tavla")).headers.get("location")).toContain("/login");
  });

  it("leave other paths alone in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await visit("/devices")).headers.get("location")).toContain("/login");
  });
});
