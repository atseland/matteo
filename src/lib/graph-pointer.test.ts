import { afterEach, describe, expect, it } from "vitest";
import { describePointer, marker, type Figure } from "@/lib/ui-types";
import { createConversation, insertMessage, recentMessages } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import { resolveGraphPointer } from "./graph-pointer";

const graph = (expression: string): Figure => ({
  kind: "figure",
  id: "g1",
  x: [-2, 2],
  y: [0, 4],
  curves: [{ label: "f", expression, segments: [] }],
  points: [],
  lines: [],
});

describe.skipIf(!hasDatabase)("a pointer at a graph in an older answer", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  afterEach(async () => {
    for (const user of users.splice(0)) await user.cleanup();
  });

  /** A graph, then more than the tutor reads of the history, then another graph with the same id. */
  async function student() {
    const user = await createTestUser();
    users.push(user);
    const conversation = await createConversation(user.id);
    const say = (role: "user" | "assistant", content: string, ui: Figure[] = []) =>
      insertMessage(user.id, { conversationId: conversation.id, role, content, ui });
    const older = (await say("assistant", marker(graph("x^2")), [graph("x^2")]))!;
    for (let i = 0; i < 12; i++) await say(i % 2 ? "assistant" : "user", `melding ${i}`);
    const newer = (await say("assistant", marker(graph("x+1")), [graph("x+1")]))!;
    return { id: user.id, conversationId: conversation.id, older, newer };
  }

  const curve = { kind: "pointer", target: "curve", figure: "g1", label: "f" } as const;

  it("takes the curve's expression from the answer it is in, outside the history the tutor reads", async () => {
    const alice = await student();
    expect((await recentMessages(alice.id, alice.conversationId, 10)).map((m) => m.id)).not.toContain(alice.older);
    const resolved = await resolveGraphPointer(alice.id, alice.conversationId, { ...curve, message: alice.older, expression: "forged" });
    expect(resolved).toEqual({ ...curve, message: alice.older, expression: "x^2" });
    expect(describePointer(resolved!)).toBe('<peking>{"target":"graph-curve","graph":"g1","label":"f","expression":"x^2"}</peking>');
    // Without a message, the newest graph with the id.
    expect(await resolveGraphPointer(alice.id, alice.conversationId, curve)).toMatchObject({ message: alice.newer, expression: "x+1" });
    const spot = { kind: "pointer", target: "point", figure: "g1", label: "kurven f", x: 1, y: 1, message: alice.older } as const;
    expect(await resolveGraphPointer(alice.id, alice.conversationId, spot)).toEqual({ ...spot, expression: "x^2" });
    expect(await resolveGraphPointer(alice.id, alice.conversationId, { ...curve, label: "g" })).toBeNull();
  });

  it("marks a pointer at a hole from the stored graph", async () => {
    const alice = await student();
    const holed: Figure = { ...graph("x^2"), id: "g2", points: [{ label: "L", x: 1, y: 1, open: true }] };
    await insertMessage(alice.id, { conversationId: alice.conversationId, role: "assistant", content: marker(holed), ui: [holed] });
    const spot = { kind: "pointer", target: "point", figure: "g2", label: "L", x: 1, y: 1 } as const;
    expect(await resolveGraphPointer(alice.id, alice.conversationId, spot)).toMatchObject({ ...spot, point: 0, open: true });
    const forged = { ...spot, point: 3, curve: "g" };
    expect(await resolveGraphPointer(alice.id, alice.conversationId, forged)).not.toHaveProperty("curve");
  });

  it("resolves nothing from another student's message", async () => {
    const alice = await student();
    const bob = await student();
    const hers = { ...curve, message: alice.older };
    expect(await resolveGraphPointer(bob.id, alice.conversationId, hers)).toBeNull();
    expect(await resolveGraphPointer(bob.id, bob.conversationId, hers)).toBeNull();
    const spot = { kind: "pointer", target: "point", figure: "g1", label: "kurven f", x: 1, y: 1, message: alice.older } as const;
    expect(await resolveGraphPointer(bob.id, bob.conversationId, spot)).toBeNull();
  });
});
