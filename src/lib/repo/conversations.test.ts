import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestUser, hasDatabase } from "@/test/db";
import {
  createConversation,
  deleteConversation,
  DEFAULT_TITLE,
  getConversation,
  insertMessage,
  listConversations,
  listMessages,
  setTitleIfDefault,
} from "./conversations";

// Access control lives in these queries (there is no row-level security),
// so they are tested directly against Postgres.
describe.skipIf(!hasDatabase)("conversation repository (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("only returns a user's own conversations and messages", async () => {
    const conv = await createConversation(alice.id);
    await insertMessage({ conversationId: conv.id, role: "user", content: "Hei" });

    expect(await getConversation(alice.id, conv.id)).not.toBeNull();
    expect(await getConversation(bob.id, conv.id)).toBeNull();
    expect((await listConversations(bob.id)).map((c) => c.id)).not.toContain(conv.id);
    expect(await listMessages(alice.id, conv.id)).toHaveLength(1);
    expect(await listMessages(bob.id, conv.id)).toHaveLength(0);
  });

  it("stores how many CAS calls checked an answer", async () => {
    const conv = await createConversation(alice.id);
    await insertMessage({ conversationId: conv.id, role: "user", content: "Løs x^2=4" });
    await insertMessage({ conversationId: conv.id, role: "assistant", content: "…", casCalls: 2 });
    const [question, answer] = await listMessages(alice.id, conv.id);
    expect(question.cas_calls).toBe(0);
    expect(answer.cas_calls).toBe(2);
  });

  it("does not let another user delete a conversation", async () => {
    const conv = await createConversation(alice.id);
    expect(await deleteConversation(bob.id, conv.id)).toBe(false);
    expect(await deleteConversation(alice.id, conv.id)).toBe(true);
    expect(await getConversation(alice.id, conv.id)).toBeNull();
  });

  it("sets the title from the first message only", async () => {
    const conv = await createConversation(alice.id);
    expect(conv.title).toBe(DEFAULT_TITLE);
    await setTitleIfDefault(conv.id, "Hvordan deriverer jeg ln(x)?");
    await setTitleIfDefault(conv.id, "Et senere spørsmål");
    expect((await getConversation(alice.id, conv.id))?.title).toBe("Hvordan deriverer jeg ln(x)?");
  });
});
