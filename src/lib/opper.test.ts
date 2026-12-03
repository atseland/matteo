import { afterEach, describe, expect, it, vi } from "vitest";
import { describeOpperError, embed, OpperError } from "./opper";

describe("Opper errors", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps the status and a short code, not the response text, which can echo what a student wrote", async () => {
    vi.stubEnv("OPPER_API_KEY", "op-secret");
    const body = JSON.stringify({ error: { code: "invalid_input", message: "Input 'Hjelp meg med oppgave 3, passord hunter2' is bad" } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 400 })));
    const error = await embed("m", ["hemmelig elevtekst"]).catch((e) => e);
    expect(error).toBeInstanceOf(OpperError);
    expect(error.status).toBe(400);
    expect(error.message).toBe("Opper request failed with status 400 (invalid_input)");
    expect(describeOpperError(error)).toBe("OpperError status=400 code=invalid_input");
    expect(JSON.stringify([error.message, describeOpperError(error)])).not.toMatch(/hunter2|elevtekst|op-secret/);
  });

  it("drops an error code that isn't on the list of known codes, short identifiers included", async () => {
    vi.stubEnv("OPPER_API_KEY", "op-secret");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "req_8f3a2c1d" }), { status: 422 })));
    const error = await embed("m", ["x"]).catch((e) => e);
    expect(describeOpperError(error)).toBe("OpperError status=422");
  });

  it("asks the budget before every HTTP attempt, retries included, and stops when it says no", async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv("OPPER_API_KEY", "op-secret");
      const fetchMock = vi.fn(async () => new Response("{}", { status: 503 }));
      vi.stubGlobal("fetch", fetchMock);
      let asked = 0;
      // Two attempts are paid for; the third is refused.
      const outcome = embed("m", ["x"], 1000, async () => ++asked <= 2).catch((e) => e);
      await vi.advanceTimersByTimeAsync(60_000);
      const error = await outcome;
      expect(asked).toBe(3);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(describeOpperError(error)).toBe("OpperError status=none code=budget_exhausted");
    } finally {
      vi.useRealTimers();
    }
  });

  it("makes no call, and asks no budget, once the answer is aborted", async () => {
    vi.stubEnv("OPPER_API_KEY", "op-secret");
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const stopped = new AbortController();
    stopped.abort();
    let asked = 0;
    const error = await embed("m", ["x"], 1000, async () => (asked++, true), stopped.signal).catch((e) => e);
    expect(describeOpperError(error)).toBe("OpperError status=none code=aborted");
    expect(asked).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops retrying when aborted during the wait between attempts", async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv("OPPER_API_KEY", "op-secret");
      const fetchMock = vi.fn(async () => new Response("{}", { status: 503 }));
      vi.stubGlobal("fetch", fetchMock);
      const stopped = new AbortController();
      const outcome = embed("m", ["x"], 1000, undefined, stopped.signal).catch((e) => e);
      await vi.advanceTimersByTimeAsync(10);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      stopped.abort();
      await vi.advanceTimersByTimeAsync(10);
      expect(describeOpperError(await outcome)).toBe("OpperError status=none code=aborted");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("describes other errors by their type only", () => {
    expect(describeOpperError(new TypeError("fetch failed: https://api.opper.ai?key=op-secret"))).toBe("TypeError");
    expect(describeOpperError("text")).toBe("string");
  });
});
