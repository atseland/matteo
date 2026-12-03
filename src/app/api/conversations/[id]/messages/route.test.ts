import { afterEach, describe, expect, it, vi } from "vitest";
import { createConversation, insertMessage } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { Board } from "@/lib/ui-types";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

import { GET } from "./route";

const board: Board = { kind: "board", id: "b1", title: "Derivasjon", lines: [{ latex: "f(x)=x^2" }], marks: [] };

describe.skipIf(!hasDatabase)("GET /api/conversations/[id]/messages with the board v2 turned on later", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const user of users.splice(0)) await user.cleanup();
  });

  async function get(userId: string, conversationId: string) {
    session.user = { id: userId, email: "", name: "" };
    const res = await GET(new Request(`http://app.test/api/conversations/${conversationId}/messages`), {
      params: Promise.resolve({ id: conversationId }),
    } as never);
    return { status: res.status, body: await res.json() };
  }

  it("still gives the boards the tutor wrote while it was off, and only to their owner", async () => {
    vi.stubEnv("TAVLE_V2", "");
    const user = await createTestUser();
    const other = await createTestUser();
    users.push(user, other);
    const conversation = await createConversation(user.id);
    await insertMessage(user.id, { conversationId: conversation.id, role: "assistant", content: "Se på tavla.\n\n[[tavle:b1]]", ui: [board] });

    vi.stubEnv("TAVLE_V2", "1");
    const { status, body } = await get(user.id, conversation.id);
    expect(status).toBe(200);
    expect(body.board).toBe(true);
    expect(body.messages[0].ui).toEqual([board]);
    expect((await get(other.id, conversation.id)).status).toBe(404);
  });
});
