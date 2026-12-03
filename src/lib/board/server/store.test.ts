import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { createConversation, insertMessage, releaseAnswer, reserveAnswer } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { BoardStep } from "../stream";
import { emptyBoard, emptySecrets, type BoardState } from "./state";
import { boardSteps, loadBoard, saveBoardStep } from "./store";

const step = (version: number): BoardStep => ({ version, n: 1, si: "Her er tavla.", colours: [], ops: [{ op: "tøm" }] });
const state = (version: number): BoardState => ({ ...emptyBoard(), version, counter: version });
const secrets = { gaps: { l: { fasit: "x^2*e^x", line: "e.3", field: "e" } } };

/** A conversation of the user with a live answer reservation; the answer id is the reservation's request id. */
async function reserved(userId: string) {
  const conversation = (await createConversation(userId)).id;
  const answer = randomUUID();
  const r = await reserveAnswer(userId, conversation, answer, { ttlMs: 600_000, perUser: 100, everyone: 1000 });
  if (!r.ok) throw new Error(r.reason);
  return { conversation, answer };
}

describe.skipIf(!hasDatabase)("the board store (Postgres)", () => {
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

  it("saves steps on top of the version they were built from, and loads the board with its secrets", async () => {
    const { conversation, answer } = await reserved(alice.id);
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(true);
    // Another writer built on version 1 too: it is turned away, and nothing of it is kept.
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(false);
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: state(2), secrets });
    expect((await boardSteps(alice.id, conversation)).map((s) => s.version)).toEqual([1, 2]);
  });

  it("writes a step only while the answer's reservation is live, and ties the steps to the answer in the same transaction as the message", async () => {
    const { conversation, answer } = await reserved(alice.id);
    // An answer that doesn't hold the reservation (taken over, or never reserved) can't write the board.
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: randomUUID(), step: step(1) })).toBe(false);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    const message = await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "svar", reservedBy: answer, boardAnswer: true });
    expect(message).not.toBeNull();
    expect((await boardSteps(alice.id, conversation, message!)).map((s) => [s.version, s.messageId])).toEqual([[1, message]]);
    await releaseAnswer(alice.id, conversation, answer);
    // Released: the late writer is turned away.
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(false);
  });

  it("never lets another user read or write the board or its steps", async () => {
    const { conversation, answer } = await reserved(alice.id);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    // Bob can't read Alice's board (he gets an empty one) or her steps.
    expect(await loadBoard(bob.id, conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await boardSteps(bob.id, conversation)).toEqual([]);
    // Bob can't write to Alice's conversation, even with her answer's id.
    const before = await loadBoard(alice.id, conversation);
    expect(await saveBoardStep(bob.id, conversation, { fromVersion: 1, state: state(9), secrets: emptySecrets(), answerId: answer, step: step(9) })).toBe(false);
    expect(await loadBoard(alice.id, conversation)).toEqual(before);
    // Nor start the first board in a conversation of hers that has none yet.
    const fresh = await reserved(alice.id);
    expect(await saveBoardStep(bob.id, fresh.conversation, { fromVersion: 0, state: state(1), secrets: emptySecrets(), answerId: fresh.answer, step: step(1) })).toBe(false);
    expect(await query("SELECT 1 FROM board_states WHERE conversation_id = $1", [fresh.conversation])).toEqual([]);
    // Nor have his message take her steps.
    const own = await reserved(bob.id);
    const theirs = await insertMessage(bob.id, { conversationId: conversation, role: "assistant", content: "x", reservedBy: answer, boardAnswer: true });
    expect(theirs).toBeNull();
    expect((await boardSteps(alice.id, conversation)).map((s) => s.messageId)).toEqual([null]);
    // And a board in Bob's own conversation is his alone.
    expect(await saveBoardStep(bob.id, own.conversation, { fromVersion: 0, state: state(1), secrets: emptySecrets(), answerId: own.answer, step: step(1) })).toBe(true);
    expect(await loadBoard(alice.id, own.conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
  });
});
