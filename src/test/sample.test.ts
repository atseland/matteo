import { describe, it, expect } from "vitest";
import { createMockSupabaseClient } from "./mocks/supabase";

describe("test infrastructure", () => {
  it("works with basic assertions", () => {
    expect(1 + 1).toBe(2);
  });

  it("creates a mock Supabase client", () => {
    const client = createMockSupabaseClient();
    expect(client.from).toBeDefined();
    expect(client.auth.getUser).toBeDefined();
    expect(client.storage.from).toBeDefined();
  });

  it("mock client returns expected defaults", async () => {
    const client = createMockSupabaseClient();
    const { data } = await client.auth.getUser();
    expect(data.user).toBeNull();
  });
});
