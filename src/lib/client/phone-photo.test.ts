import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatUIMessage } from "@/lib/chat-types";
import { hasNewPhoto, photoIds, sendPhoto } from "./phone-photo";

const photo = (id: string, image: string, role: "user" | "assistant" = "user"): ChatUIMessage => ({
  id,
  role,
  parts: [{ type: "data-image", data: image }],
});

describe("hasNewPhoto", () => {
  const before = [photo("1", "a")];
  const known = new Set(photoIds(before));

  it("is true only for a photo that wasn't there", () => {
    expect(hasNewPhoto(known, before)).toBe(false);
    expect(hasNewPhoto(known, [...before, { id: "2", role: "user", parts: [{ type: "text", text: "Hei" }] }])).toBe(false);
    expect(hasNewPhoto(known, [...before, photo("3", "b")])).toBe(true);
  });

  it("is not fooled when the saved copy of a message gets a new id", () => {
    expect(hasNewPhoto(known, [photo("saved", "a")])).toBe(false);
  });
});

describe("sendPhoto", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stream = (...chunks: object[]) =>
    new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });

  it("sends the photo and the question to the conversation, and reports a failed answer", async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      stream({ type: "error", errorText: "Demoen svarer ikke." })
    );
    vi.stubGlobal("fetch", fetch);
    const outcome = await sendPhoto("conv", "img", "Riktig?");
    expect(outcome.sent).toBe(true);
    expect(outcome.sent && (await outcome.answer)).toBe("Demoen svarer ikke.");
    const body = JSON.parse(String(fetch.mock.calls[0][1].body));
    expect(body.conversationId).toBe("conv");
    expect(body.message.parts).toEqual([
      { type: "data-image", data: "img" },
      { type: "text", text: "Riktig?" },
    ]);
  });

  it("gives the server's reason when the message is turned down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Vent litt." }, { status: 409 })));
    expect(await sendPhoto("conv", "img", "")).toEqual({ sent: false, status: 409, error: "Vent litt." });
  });

  it("counts a message that was saved before the connection broke as sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/chat") throw new TypeError("network");
        return Response.json({ messages: [{ image_id: "img" }] });
      })
    );
    expect((await sendPhoto("conv", "img", "")).sent).toBe(true);
    expect((await sendPhoto("conv", "other", "")).sent).toBe(false);
  });
});
