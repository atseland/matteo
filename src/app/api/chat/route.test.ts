import { afterEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { ALREADY_SENT } from "@/lib/chat-types";
import { createConversation, hasImageMessage, insertMessage, listMessages, reserveAnswer } from "@/lib/repo/conversations";
import { insertImage } from "@/lib/repo/images";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

import { POST } from "./route";

function send(userId: string, conversationId: string, imageId: string) {
  session.user = { id: userId, email: "", name: "" };
  const message = { role: "user", parts: [{ type: "data-image", data: imageId }] };
  return POST(new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId, message }) }));
}

describe.skipIf(!hasDatabase)("POST /api/chat with a photo that already arrived", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];

  async function studentWithSentPhoto() {
    const user = await createTestUser();
    users.push(user);
    const conversation = await createConversation(user.id);
    const image = await insertImage(user.id, "image/jpeg", Buffer.from("x"), { userBytes: 1000, totalBytes: 1e12 });
    if (!image.ok) throw new Error(image.reason);
    await insertMessage(user.id, { conversationId: conversation.id, role: "user", content: "Se her", imageId: image.id });
    return { id: user.id, conversationId: conversation.id, imageId: image.id };
  }

  afterEach(async () => {
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = $1", [`chat:${user.id}`]);
      await user.cleanup();
    }
  });

  it("saves nothing more and says the photo is sent, also while it is being answered", async () => {
    const alice = await studentWithSentPhoto();
    for (const answering of [false, true]) {
      if (answering) await reserveAnswer(alice.id, alice.conversationId, crypto.randomUUID());
      const res = await send(alice.id, alice.conversationId, alice.imageId);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe(ALREADY_SENT);
    }
    expect((await listMessages(alice.id, alice.conversationId)).messages).toHaveLength(1);
  });

  it("tells another student nothing about the photo", async () => {
    const alice = await studentWithSentPhoto();
    const bob = await studentWithSentPhoto();
    expect(await hasImageMessage(alice.id, alice.conversationId, alice.imageId)).toBe(true);
    expect(await hasImageMessage(bob.id, alice.conversationId, alice.imageId)).toBe(false);
    expect((await send(bob.id, alice.conversationId, alice.imageId)).status).toBe(404);
  });
});
