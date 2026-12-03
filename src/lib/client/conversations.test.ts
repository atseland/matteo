import { describe, expect, it } from "vitest";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Conversation } from "@/lib/repo/conversations";
import { mergeConversations, mergeNewest } from "./conversations";

const msg = (id: string): ChatUIMessage => ({ id, role: "user", parts: [{ type: "text", text: id }] });
const ids = (messages: ChatUIMessage[]) => messages.map((m) => m.id);

const conv = (id: string, updated: string, title = id): Conversation => ({
  id,
  title,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: updated,
});

describe("mergeConversations", () => {
  it("lets the fetched row win, with no duplicates, newest first", () => {
    const existing = [conv("a", "2026-03-03T00:00:00.000Z", "old title"), conv("b", "2026-03-02T00:00:00.000Z")];
    const fetched = [conv("b", "2026-03-05T00:00:00.000Z", "fresh"), conv("c", "2026-03-04T00:00:00.000Z")];
    const merged = mergeConversations(existing, fetched);
    expect(merged.map((c) => c.id)).toEqual(["b", "c", "a"]);
    expect(merged.find((c) => c.id === "b")?.title).toBe("fresh");
  });

  it("keeps a stable order for equal times", () => {
    const t = "2026-03-03T00:00:00.000Z";
    expect(mergeConversations([conv("a", t)], [conv("b", t)]).map((c) => c.id)).toEqual(["b", "a"]);
  });
});

describe("mergeNewest", () => {
  it("keeps older pages already loaded and takes the newest page from the server", () => {
    const current = ["a", "b", "c", "d", "e"].map(msg);
    const newest = ["d", "e", "f"].map(msg);
    expect(ids(mergeNewest(current, newest).messages)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(mergeNewest(current, newest).keptOlder).toBe(true);
  });

  it("replaces what is on screen when the page starts at the first message shown", () => {
    const result = mergeNewest(["a", "b"].map(msg), ["a", "b", "c"].map(msg));
    expect(ids(result.messages)).toEqual(["a", "b", "c"]);
    expect(result.keptOlder).toBe(false);
  });

  it("replaces what is on screen when the page has moved past it, or the screen is empty", () => {
    expect(mergeNewest(["a", "b"].map(msg), ["x", "y"].map(msg)).keptOlder).toBe(false);
    expect(ids(mergeNewest([], ["x"].map(msg)).messages)).toEqual(["x"]);
  });

  it("replaces locally made ids from the tail with the saved ones", () => {
    const current = [msg("a"), msg("b"), msg("local-1"), msg("local-2")];
    expect(ids(mergeNewest(current, ["b", "m1", "m2"].map(msg)).messages)).toEqual(["a", "b", "m1", "m2"]);
  });
});
