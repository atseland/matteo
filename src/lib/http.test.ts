import { describe, expect, it } from "vitest";
import { readBodyWithLimit, readJsonWithLimit } from "./http";

function post(body: BodyInit | null, headers?: Record<string, string>) {
  return new Request("http://localhost/x", { method: "POST", body, headers });
}

/** A request whose body streams `chunks`, with no Content-Length unless given. */
function streamed(chunks: string[], headers?: Record<string, string>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Request("http://localhost/x", {
    method: "POST",
    body: stream,
    headers,
    duplex: "half",
  } as RequestInit);
}

describe("readBodyWithLimit", () => {
  it("returns a body under the limit", async () => {
    const body = await readBodyWithLimit(post("hello"), 10);
    expect(new TextDecoder().decode(body as Uint8Array)).toBe("hello");
  });

  it("accepts a body of exactly the limit", async () => {
    expect(await readBodyWithLimit(post("12345"), 5)).not.toBe("too_large");
  });

  it("rejects a body over the limit by its Content-Length", async () => {
    expect(await readBodyWithLimit(post("x".repeat(20)), 10)).toBe("too_large");
  });

  it("rejects a streamed body over the limit without Content-Length", async () => {
    const request = streamed(["12345", "67890", "x"]);
    expect(request.headers.get("content-length")).toBeNull();
    expect(await readBodyWithLimit(request, 10)).toBe("too_large");
  });

  it("counts real bytes when Content-Length understates the body", async () => {
    const request = streamed(["x".repeat(50)], { "content-length": "3" });
    expect(await readBodyWithLimit(request, 10)).toBe("too_large");
  });

  it("returns an empty body when there is none", async () => {
    const body = await readBodyWithLimit(new Request("http://localhost/x"), 10);
    expect((body as Uint8Array).byteLength).toBe(0);
  });
});

describe("readJsonWithLimit", () => {
  it("parses JSON under the limit", async () => {
    expect(await readJsonWithLimit(post('{"a":1}'), 100)).toEqual({ a: 1 });
  });

  it("returns too_large over the limit", async () => {
    expect(await readJsonWithLimit(post(JSON.stringify({ a: "x".repeat(100) })), 10)).toBe("too_large");
  });

  it("returns null for invalid JSON", async () => {
    expect(await readJsonWithLimit(post("{nope"), 100)).toBeNull();
  });

  it("returns null for an empty body", async () => {
    expect(await readJsonWithLimit(new Request("http://localhost/x"), 100)).toBeNull();
  });
});
