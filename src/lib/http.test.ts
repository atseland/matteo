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

  it("rejects a body over the limit by its Content-Length without reading it", async () => {
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled = true;
        controller.enqueue(new Uint8Array(20));
        controller.close();
      },
    }, { highWaterMark: 0 }); // no read-ahead: pull runs only when something reads
    // A plain object, so the header is certainly there (a real Request may drop or recompute Content-Length).
    const request = { headers: new Headers({ "content-length": "20" }), body } as unknown as Request;
    expect(request.headers.get("content-length")).toBe("20");
    expect(await readBodyWithLimit(request, 10)).toBe("too_large");
    expect(pulled).toBe(false);
  });

  it("rejects a streamed body over the limit without Content-Length", async () => {
    const request = streamed(["12345", "67890", "x"]);
    expect(request.headers.get("content-length")).toBeNull();
    expect(await readBodyWithLimit(request, 10)).toBe("too_large");
  });

  it("counts real bytes when Content-Length understates the body", async () => {
    const stream = streamed(["x".repeat(50)]).body!;
    const request = { headers: new Headers({ "content-length": "3" }), body: stream } as unknown as Request;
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
