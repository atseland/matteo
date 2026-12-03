import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { createConversation, insertMessage } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { BoardStep } from "../stream";
import { emptyBoard, emptySecrets, type BoardState } from "./state";
import { attachBoardSteps, boardSteps, loadBoard, saveBoardStep } from "./store";

const step = (version: number): BoardStep => ({ version, n: 1, si: "Her er tavla.", colours: [], ops: [{ op: "tøm" }] });
const state = (version: number): BoardState => ({ ...emptyBoard(), version, counter: version });
const secrets = { gaps: { l: { fasit: "x^2*e^x", line: "e.3", field: "e" } } };

describe.skipIf(!hasDatabase)("the board store (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;
  let conversation: string;

  beforeAll(async () => {
    alice = await createTestUser();
    bob = await createTestUser();
    conversation = (await createConversation(alice.id)).id;
  });

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("saves steps on top of the version they were built from, and loads the board with its secrets", async () => {
    const answer = randomUUID();
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: state(1), secrets, answerId: answer, step: step(1) })).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(true);
    // Another writer built on version 1 too: it is turned away, and nothing of it is kept.
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(false);
    expect(await loadBoard(alice.id, conversation)).toEqual({ board: state(2), secrets });
    expect((await boardSteps(alice.id, conversation)).map((s) => s.version)).toEqual([1, 2]);

    const message = await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "svar" });
    expect(await attachBoardSteps(alice.id, conversation, answer, message!)).toBe(2);
    expect((await boardSteps(alice.id, conversation, message!)).map((s) => s.messageId)).toEqual([message, message]);
  });

  it("never lets another user read or write the board or its steps", async () => {
    const answer = randomUUID();
    // Bob can't read Alice's board (he gets an empty one) or her steps.
    expect(await loadBoard(bob.id, conversation)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await boardSteps(bob.id, conversation)).toEqual([]);
    // Bob can't write to Alice's conversation, on top of her version or as a first board.
    const before = await loadBoard(alice.id, conversation);
    expect(await saveBoardStep(bob.id, conversation, { fromVersion: before.board.version, state: state(9), secrets: emptySecrets(), answerId: answer, step: step(9) })).toBe(false);
    expect(await loadBoard(alice.id, conversation)).toEqual(before);
    const [{ count }] = await query<{ count: string }>("SELECT count(*) FROM board_steps WHERE answer_id = $1", [answer]);
    expect(Number(count)).toBe(0);
    // Nor tie her steps to a message.
    const steps = await boardSteps(alice.id, conversation);
    const message = await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "svar 2" });
    const [{ answer_id }] = await query<{ answer_id: string }>("SELECT answer_id FROM board_steps WHERE conversation_id = $1 LIMIT 1", [conversation]);
    expect(await attachBoardSteps(bob.id, conversation, answer_id, message!)).toBe(0);
    expect(await boardSteps(alice.id, conversation)).toEqual(steps);

    // Nor start the first board in a conversation of hers that has none yet.
    const fresh = (await createConversation(alice.id)).id;
    expect(await saveBoardStep(bob.id, fresh, { fromVersion: 0, state: state(1), secrets: emptySecrets(), answerId: answer, step: step(1) })).toBe(false);
    expect(await query("SELECT 1 FROM board_states WHERE conversation_id = $1", [fresh])).toEqual([]);

    // And a board in Bob's own conversation is his alone.
    const own = (await createConversation(bob.id)).id;
    expect(await saveBoardStep(bob.id, own, { fromVersion: 0, state: state(1), secrets: emptySecrets(), answerId: answer, step: step(1) })).toBe(true);
    expect(await loadBoard(alice.id, own)).toEqual({ board: emptyBoard(), secrets: emptySecrets() });
    expect(await saveBoardStep(alice.id, own, { fromVersion: 1, state: state(2), secrets, answerId: answer, step: step(2) })).toBe(false);
  });
});
