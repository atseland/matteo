import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { createConversation, insertMessage, releaseAnswer, reserveAnswer } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { BoardStep } from "../stream";
import { emptyBoard, emptySecrets, type BoardState } from "./state";
import { withTransaction } from "@/lib/db";
import { attachAnswerSteps, BoardMovedError, boardSteps, loadBoard, saveBoardStep } from "./store";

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

  // The app allows few answers at once in the whole database (TUTOR_MAX_ACTIVE_ANSWERS), and other test files run
  // meanwhile: what a test reserved is let go when it ends.
  afterEach(async () => {
    await query(
      `UPDATE conversations SET answer_request_id = NULL, answer_expires_at = NULL WHERE user_id = ANY($1) AND answer_request_id IS NOT NULL`,
      [[alice.id, bob.id]]
    );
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

  it("stores a board and a step with characters Postgres can't hold (NUL, half a character) made storable", async () => {
    const { conversation, answer } = await reserved(alice.id);
    const bad = "f(x)=x^2\u0000+\ud800";
    const withBad: BoardState = {
      ...state(1),
      fields: [{ kind: "elevarbeid", id: "ark", column: "venstre", source: "bilde", confirmed: false, reading: randomUUID(), lines: [{ source: null, tex: "?", raw: bad, role: "elev", check: null, dels: [] }] }],
    } as BoardState;
    const badStep: BoardStep = { ...step(1), si: bad };
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: withBad, secrets, answerId: answer, step: badStep })).toBe(true);
    const loaded = await loadBoard(alice.id, conversation);
    const field = loaded.board.fields[0];
    expect(field.kind === "elevarbeid" && field.lines[0].raw).toBe("f(x)=x^2+\ufffd");
    expect((await boardSteps(alice.id, conversation))[0].si).toBe("f(x)=x^2+\ufffd");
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

  it("drops the steps of an answer that ended without its message, and restores the board to the last kept step", async () => {
    const { conversation, answer } = await reserved(alice.id);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets: emptySecrets(), answerId: answer, step: step(1) })).toBe(true);
    expect(await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "svar", reservedBy: answer, boardAnswer: true })).not.toBeNull();
    await releaseAnswer(alice.id, conversation, answer);

    // The next answer draws two steps, then its worker dies before the message is saved.
    const lost = randomUUID();
    expect((await reserveAnswer(alice.id, conversation, lost, { ttlMs: 600_000, perUser: 100, everyone: 1000 })).ok).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: lost, step: step(2) })).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 2, state: state(3), secrets, answerId: lost, step: step(3) })).toBe(true);
    // While that answer holds the reservation, its steps stand.
    expect((await loadBoard(alice.id, conversation)).board.version).toBe(3);
    await releaseAnswer(alice.id, conversation, lost);

    expect(await loadBoard(alice.id, conversation)).toEqual({ board: state(1), secrets: emptySecrets() });
    expect((await boardSteps(alice.id, conversation)).map((s) => s.version)).toEqual([1]);
    // And the board goes on from there.
    const again = randomUUID();
    expect((await reserveAnswer(alice.id, conversation, again, { ttlMs: 600_000, perUser: 100, everyone: 1000 })).ok).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets: emptySecrets(), answerId: again, step: step(2) })).toBe(true);
  });

  it("empties a board whose only steps were lost", async () => {
    const { conversation, answer } = await reserved(alice.id);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    await releaseAnswer(alice.id, conversation, answer);
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await query("SELECT 1 FROM board_states WHERE conversation_id = $1", [conversation])).toEqual([]);
  });

  it("ties steps to a message only in the session user's own conversation", async () => {
    const { conversation, answer } = await reserved(alice.id);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    const [{ id: message }] = await query<{ id: string }>(
      `INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'assistant', 'x') RETURNING id`,
      [conversation]
    );
    expect(await withTransaction((c) => attachAnswerSteps(c, bob.id, conversation, answer, message))).toBe(0);
    expect((await boardSteps(alice.id, conversation)).map((s) => s.messageId)).toEqual([null]);
    expect(await withTransaction((c) => attachAnswerSteps(c, alice.id, conversation, answer, message))).toBe(1);
  });

  it("keeps a code step saved with the student's message, even when the answer after it fails", async () => {
    const { conversation, answer } = await reserved(alice.id);
    const message = await insertMessage(alice.id, {
      conversationId: conversation,
      role: "user",
      content: "Svaret mitt i luka: 2*x",
      reservedBy: answer,
      boardStep: { fromVersion: 0, state: state(1), secrets, step: step(1) },
    });
    expect(message).not.toBeNull();
    // The tutor's answer never came: the step stays, tied to the student's message.
    await releaseAnswer(alice.id, conversation, answer);
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: state(1), secrets });
    expect((await boardSteps(alice.id, conversation)).map((s) => [s.version, s.messageId])).toEqual([[1, message]]);

    // On a board that moved on meanwhile, neither the message nor the step is written.
    const next = randomUUID();
    expect((await reserveAnswer(alice.id, conversation, next, { ttlMs: 600_000, perUser: 100, everyone: 1000 })).ok).toBe(true);
    await expect(
      insertMessage(alice.id, { conversationId: conversation, role: "user", content: "x", reservedBy: next, boardStep: { fromVersion: 0, state: state(1), secrets, step: step(1) } })
    ).rejects.toThrow(BoardMovedError);
    expect(await query("SELECT 1 FROM messages WHERE conversation_id = $1", [conversation])).toHaveLength(1);
    // Nor in another user's conversation.
    expect(
      await insertMessage(bob.id, { conversationId: conversation, role: "user", content: "x", reservedBy: next, boardStep: { fromVersion: 1, state: state(2), secrets, step: step(2) } })
    ).toBeNull();
    expect((await loadBoard(alice.id, conversation)).board.version).toBe(1);
    await releaseAnswer(alice.id, conversation, next);
  });
});
