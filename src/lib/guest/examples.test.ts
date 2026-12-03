import { describe, expect, it } from "vitest";
import { detectImageType } from "@/lib/images";
import { MARKER, type Figure } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

describe("the guests' example conversations", () => {
  it("are three complete conversations, each starting with the student and ending with the tutor", async () => {
    const examples = await loadExampleConversations();
    expect(examples).toHaveLength(3);
    for (const example of examples) {
      expect(example.title).toMatch(/^Eksempel: /);
      expect(example.messages[0].role).toBe("user");
      expect(example.messages.at(-1)?.role).toBe("assistant");
    }
  });

  it("have everything their answers show: figures for the markers, sources on NDLA, the photo", async () => {
    const examples = await loadExampleConversations();
    for (const message of examples.flatMap((e) => e.messages)) {
      for (const [, , id] of message.content.matchAll(MARKER)) {
        expect(message.ui?.some((u) => u.kind !== "pointer" && u.id === id)).toBe(true);
      }
      for (const source of message.sources ?? []) {
        if (source.url) expect(source.url).toMatch(/^https:\/\/ndla\.no\//);
      }
    }
    const images = examples.flatMap((e) => e.messages).flatMap((m) => (m.image ? [m.image] : []));
    expect(images).toHaveLength(1);
    expect(detectImageType(images[0].data)).toBe("image/jpeg");
    // Every new guest gets a copy, so it stays small.
    expect(images[0].data.byteLength).toBeLessThan(150 * 1024);
  });

  it("lead with the limit: a graph with a hole at (2, 4), which the student then points at", async () => {
    const [first] = await loadExampleConversations();
    const figure = first.messages.flatMap((m) => m.ui ?? []).find((u): u is Figure => u.kind === "figure");
    expect(figure?.points).toContainEqual(expect.objectContaining({ x: 2, y: 4, open: true }));
    expect(first.messages.flatMap((m) => m.ui ?? [])).toContainEqual(
      expect.objectContaining({ kind: "pointer", target: "point", figure: figure!.id, x: 2, y: 4 })
    );
  });
});
