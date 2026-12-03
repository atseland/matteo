import { describe, expect, it } from "vitest";
import type { ChatUIMessage } from "@/lib/chat-types";
import { mergeNewest } from "./conversations";

const msg = (id: string): ChatUIMessage => ({ id, role: "user", parts: [{ type: "text", text: id }] });
const ids = (messages: ChatUIMessage[]) => messages.map((m) => m.id);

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
