import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { getGiac, giacPath } from "./giac";

describe.skipIf(!existsSync(giacPath()))("warming the CAS at server start", () => {
  afterAll(() => getGiac().close());

  it("starts Giac without waiting for it, so the first answer doesn't", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { warmCas } = await import("./warm");
    expect(warmCas()).toBeUndefined();
    await vi.waitFor(() => expect(info).toHaveBeenCalledWith(expect.stringMatching(/^\[cas\] warm: ok in \d+ ms$/)), { timeout: 30_000 });
    info.mockRestore();
  });
});
