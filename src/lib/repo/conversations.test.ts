import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { insertImage } from "@/lib/repo/images";
import { createTestUser, hasDatabase } from "@/test/db";
import type { Board } from "@/lib/ui-types";
import {
  createConversation,
  deleteConversation,
  DEFAULT_TITLE,
  findBoard,
  getConversation,
  getImageMeta,
  insertMessage,
  listConversations,
  listMessages,
  MAX_CONVERSATIONS,
  recentMessages,
  markAnswerStopped,
  releaseAnswer,
  renameConversation,
  reserveAnswer,
  setTitleIfDefault,
  startAnswer,
  startConversation,
  touchConversation,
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
    await insertMessage(alice.id, { conversationId: conv.id, role: "user", content: "Hei" });

    expect(await getConversation(alice.id, conv.id)).not.toBeNull();
    expect(await getConversation(bob.id, conv.id)).toBeNull();
    expect((await listConversations(bob.id)).conversations.map((c) => c.id)).not.toContain(conv.id);
    expect((await listMessages(alice.id, conv.id)).messages).toHaveLength(1);
    expect((await listMessages(bob.id, conv.id)).messages).toHaveLength(0);
  });

  it("finds a board only in the user's own conversation", async () => {
    const board: Board = { kind: "board", id: "t-own1", lines: [{ latex: "x^2 = 4" }], marks: [] };
    const conv = await createConversation(alice.id);
    await insertMessage(alice.id, { conversationId: conv.id, role: "assistant", content: "[[tavle:t-own1]]", ui: [board] });
    expect(await findBoard(alice.id, conv.id, "t-own1")).toEqual(board);
    expect(await findBoard(alice.id, conv.id, "t-none")).toBeNull();
    // Bob names Alice's board, in her conversation or in his own: nothing.
    expect(await findBoard(bob.id, conv.id, "t-own1")).toBeNull();
    const bobs = await createConversation(bob.id);
    expect(await findBoard(bob.id, bobs.id, "t-own1")).toBeNull();
    // A board in a student's message (the client can't place one) isn't a board.
    await insertMessage(bob.id, { conversationId: bobs.id, role: "user", content: "x", ui: [{ ...board, id: "t-fake" } as never] });
    expect(await findBoard(bob.id, bobs.id, "t-fake")).toBeNull();
  });

  it("stores text with NUL and half characters, which Postgres would turn away", async () => {
    const conv = await createConversation(alice.id);
    const bad = "a\u0000b\ud800c";
    const board: Board = { kind: "board", id: "t-nul1", lines: [{ latex: bad }], marks: [] };
    const id = await insertMessage(alice.id, { conversationId: conv.id, role: "assistant", content: bad, ui: [board] });
    expect(id).not.toBeNull();
    const [saved] = (await listMessages(alice.id, conv.id)).messages;
    expect(saved.content).toBe("ab\ufffdc");
    expect((saved.ui[0] as Board).lines[0].latex).toBe("ab\ufffdc");
  });

  it("stores how many CAS calls checked an answer", async () => {
    const conv = await createConversation(alice.id);
    await insertMessage(alice.id, { conversationId: conv.id, role: "user", content: "Løs x^2=4" });
    await insertMessage(alice.id, { conversationId: conv.id, role: "assistant", content: "…", casCalls: 2 });
    const [question, answer] = (await listMessages(alice.id, conv.id)).messages;
    expect(question.cas_calls).toBe(0);
    expect(answer.cas_calls).toBe(2);
  });

  it("does not let another user delete a conversation", async () => {
    const conv = await createConversation(alice.id);
    expect(await deleteConversation(bob.id, conv.id)).toBe("not_found");
    expect(await deleteConversation(alice.id, conv.id)).toBe("deleted");
    expect(await getConversation(alice.id, conv.id)).toBeNull();
  });

  it("does not let another user rename a conversation", async () => {
    const conv = await createConversation(alice.id);
    expect(await renameConversation(bob.id, conv.id, "Bob var her")).toBe(false);
    expect((await getConversation(alice.id, conv.id))?.title).toBe(DEFAULT_TITLE);
    expect(await renameConversation(alice.id, conv.id, "Derivasjon")).toBe(true);
    expect((await getConversation(alice.id, conv.id))?.title).toBe("Derivasjon");
  });

  it("reuses the user's own empty conversation, never another user's", async () => {
    const carol = await createTestUser();
    const dave = await createTestUser();
    try {
      const empty = await startConversation(carol.id);
      expect((await startConversation(carol.id)).id).toBe(empty.id);

      // Dave gets a conversation of his own, not Carol's empty one.
      const davesOwn = await startConversation(dave.id);
      expect(davesOwn.id).not.toBe(empty.id);
      expect(await getConversation(dave.id, empty.id)).toBeNull();

      // Once it has a message, starting again makes a new one.
      await insertMessage(carol.id, { conversationId: empty.id, role: "user", content: "Hei" });
      const next = await startConversation(carol.id);
      expect(next.id).not.toBe(empty.id);
      expect((await listConversations(carol.id)).conversations.map((c) => c.id)).toEqual([next.id, empty.id]);
    } finally {
      await carol.cleanup();
      await dave.cleanup();
    }
  });

  it("sets the title from the first message only", async () => {
    const conv = await createConversation(alice.id);
    expect(conv.title).toBe(DEFAULT_TITLE);
    await setTitleIfDefault(alice.id, conv.id, "Hvordan deriverer jeg ln(x)?");
    await setTitleIfDefault(alice.id, conv.id, "Et senere spørsmål");
    expect((await getConversation(alice.id, conv.id))?.title).toBe("Hvordan deriverer jeg ln(x)?");
  });

  describe("another user's conversation", () => {
    it("can't be written to: nothing is inserted", async () => {
      const conv = await createConversation(alice.id);
      expect(await insertMessage(bob.id, { conversationId: conv.id, role: "user", content: "Bob var her" })).toBeNull();
      expect((await listMessages(alice.id, conv.id)).messages).toHaveLength(0);
      expect(await insertMessage(alice.id, { conversationId: conv.id, role: "user", content: "Hei" })).not.toBeNull();
    });

    it("can't be read through recentMessages", async () => {
      const conv = await createConversation(alice.id);
      await insertMessage(alice.id, { conversationId: conv.id, role: "user", content: "Hemmelig" });
      expect(await recentMessages(bob.id, conv.id, 10)).toEqual([]);
      expect(await recentMessages(alice.id, conv.id, 10)).toHaveLength(1);
    });

    it("can't be given a title", async () => {
      const conv = await createConversation(alice.id);
      await setTitleIfDefault(bob.id, conv.id, "Bobs tittel");
      expect((await getConversation(alice.id, conv.id))?.title).toBe(DEFAULT_TITLE);
    });

    it("can't be touched", async () => {
      const conv = await createConversation(alice.id);
      await query("UPDATE conversations SET updated_at = now() - interval '1 day' WHERE id = $1", [conv.id]);
      const before = (await getConversation(alice.id, conv.id))!.updated_at;
      await touchConversation(bob.id, conv.id);
      expect((await getConversation(alice.id, conv.id))!.updated_at).toEqual(before);
      await touchConversation(alice.id, conv.id);
      expect(new Date((await getConversation(alice.id, conv.id))!.updated_at).getTime()).toBeGreaterThan(
        new Date(before).getTime()
      );
    });

    it("can't be paged through with a message id from another conversation", async () => {
      const mine = await createConversation(alice.id);
      const theirs = await createConversation(bob.id);
      const id = (await insertMessage(bob.id, { conversationId: theirs.id, role: "user", content: "Bobs" }))!;
      await insertMessage(alice.id, { conversationId: mine.id, role: "user", content: "Alices" });
      // The cursor isn't found in Alice's conversation, so it matches nothing rather than leaking a position.
      expect((await listMessages(alice.id, mine.id, { before: id })).messages).toEqual([]);
    });
  });

  it("gives an image's type only to its owner", async () => {
    const inserted = await insertImage(alice.id, "image/png", Buffer.from([1, 2, 3]));
    if (!inserted.ok) throw new Error("image not stored");
    const imageId = inserted.id;
    expect(await getImageMeta(alice.id, imageId)).toEqual({ id: imageId, mime_type: "image/png" });
    expect(await getImageMeta(bob.id, imageId)).toBeNull();
  });

  describe("long conversations", () => {
    it("returns the newest messages and pages back with `before`", async () => {
      const conv = await createConversation(alice.id);
      for (let i = 1; i <= 5; i++) {
        await insertMessage(alice.id, { conversationId: conv.id, role: i % 2 ? "user" : "assistant", content: `m${i}` });
      }
      const newest = await listMessages(alice.id, conv.id, { limit: 2 });
      expect(newest.messages.map((m) => m.content)).toEqual(["m4", "m5"]);
      expect(newest.hasMore).toBe(true);

      const older = await listMessages(alice.id, conv.id, { limit: 2, before: newest.messages[0].id });
      expect(older.messages.map((m) => m.content)).toEqual(["m2", "m3"]);
      expect(older.hasMore).toBe(true);

      const oldest = await listMessages(alice.id, conv.id, { limit: 2, before: older.messages[0].id });
      expect(oldest.messages.map((m) => m.content)).toEqual(["m1"]);
      expect(oldest.hasMore).toBe(false);
    });

    it("lists only the newest conversations", async () => {
      const erin = await createTestUser();
      try {
        await query(
          `INSERT INTO conversations (user_id, updated_at)
           SELECT $1, now() - g * interval '1 minute' FROM generate_series(1, $2::int) g`,
          [erin.id, MAX_CONVERSATIONS + 5]
        );
        const first = await listConversations(erin.id);
        expect(first.conversations).toHaveLength(MAX_CONVERSATIONS);
        expect(first.hasMore).toBe(true);

        // The next page continues where the first ended; a cursor that isn't the user's own matches nothing.
        const second = await listConversations(erin.id, { before: first.conversations.at(-1)!.id });
        expect(second.conversations).toHaveLength(5);
        expect(second.hasMore).toBe(false);
        const alicesConversation = await createConversation(alice.id);
        expect((await listConversations(erin.id, { before: alicesConversation.id })).conversations).toEqual([]);
      } finally {
        await erin.cleanup();
      }
    });
  });

  describe("answer reservation", () => {
    const limits = { ttlMs: 60_000, perUser: 5, everyone: 1_000 };

    it("lets exactly one of several simultaneous attempts win", async () => {
      const conv = await createConversation(alice.id);
      const results = await Promise.all(
        Array.from({ length: 8 }, () => reserveAnswer(alice.id, conv.id, randomUUID(), limits))
      );
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "busy")).toBe(true);
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(true);
    });

    it("frees the conversation when the holder releases, and only for the holder", async () => {
      const conv = await createConversation(alice.id);
      const holder = randomUUID();
      expect(await reserveAnswer(alice.id, conv.id, holder, limits)).toEqual({ ok: true });

      expect(await releaseAnswer(alice.id, conv.id, randomUUID())).toBe(false);
      expect(await releaseAnswer(bob.id, conv.id, holder)).toBe(false);
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(true);
      expect(await reserveAnswer(alice.id, conv.id, randomUUID(), limits)).toEqual({ ok: false, reason: "busy" });

      expect(await releaseAnswer(alice.id, conv.id, holder)).toBe(true);
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(false);
      expect(await reserveAnswer(alice.id, conv.id, randomUUID(), limits)).toEqual({ ok: true });
    });

    it("can be taken over once it has expired, and the old holder can't release the new one", async () => {
      const conv = await createConversation(alice.id);
      const first = randomUUID();
      await reserveAnswer(alice.id, conv.id, first, limits);
      await query("UPDATE conversations SET answer_expires_at = now() - interval '1 second' WHERE id = $1", [conv.id]);
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(false);

      const second = randomUUID();
      expect(await reserveAnswer(alice.id, conv.id, second, limits)).toEqual({ ok: true });
      expect(await releaseAnswer(alice.id, conv.id, first)).toBe(false);
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(true);
    });

    it("is not deleted while an answer is being written, so the answer keeps counting", async () => {
      const conv = await createConversation(alice.id);
      const holder = randomUUID();
      await reserveAnswer(alice.id, conv.id, holder, limits);
      expect(await deleteConversation(alice.id, conv.id)).toBe("busy");
      expect(await getConversation(alice.id, conv.id)).not.toBeNull();
      await releaseAnswer(alice.id, conv.id, holder);
      expect(await deleteConversation(alice.id, conv.id)).toBe("deleted");
    });

    it("can be deleted once the reservation has expired", async () => {
      const conv = await createConversation(alice.id);
      await reserveAnswer(alice.id, conv.id, randomUUID(), limits);
      await query("UPDATE conversations SET answer_expires_at = now() - interval '1 second' WHERE id = $1", [conv.id]);
      expect(await deleteConversation(alice.id, conv.id)).toBe("deleted");
    });

    it("lets only the current holder save a message", async () => {
      const conv = await createConversation(alice.id);
      const first = randomUUID();
      const message = { conversationId: conv.id, role: "assistant" as const, content: "Svar" };
      // No reservation yet: nobody holds one, so a writer claiming one is turned away.
      expect(await insertMessage(alice.id, { ...message, reservedBy: first })).toBeNull();

      await reserveAnswer(alice.id, conv.id, first, limits);
      expect(await insertMessage(alice.id, { ...message, reservedBy: randomUUID() })).toBeNull();
      expect(await insertMessage(alice.id, { ...message, reservedBy: first })).not.toBeNull();

      // The reservation ran out and a new answer started: the old worker can no longer write.
      await query("UPDATE conversations SET answer_expires_at = now() - interval '1 second' WHERE id = $1", [conv.id]);
      expect(await insertMessage(alice.id, { ...message, reservedBy: first })).toBeNull();
      const second = randomUUID();
      await reserveAnswer(alice.id, conv.id, second, limits);
      expect(await insertMessage(alice.id, { ...message, reservedBy: first })).toBeNull();
      expect(await insertMessage(alice.id, { ...message, reservedBy: second })).not.toBeNull();
      expect((await listMessages(alice.id, conv.id)).messages).toHaveLength(2);
    });

    it("refuses to start an answer that was stopped before it started, and one whose reservation is gone", async () => {
      const conv = await createConversation(alice.id);
      const holder = randomUUID();
      await reserveAnswer(alice.id, conv.id, holder, limits);
      expect(await startAnswer(alice.id, conv.id, randomUUID())).toBe(false);
      expect(await startAnswer(bob.id, conv.id, holder)).toBe(false);

      // Another user's stop does nothing; the owner's marks the reservation.
      await markAnswerStopped(bob.id, conv.id);
      expect(await startAnswer(alice.id, conv.id, holder)).toBe(true);
      await markAnswerStopped(alice.id, conv.id);
      expect(await startAnswer(alice.id, conv.id, holder)).toBe(false);
      await releaseAnswer(alice.id, conv.id, holder);

      // The mark goes with the reservation: the next answer starts normally.
      const next = randomUUID();
      await reserveAnswer(alice.id, conv.id, next, limits);
      expect(await startAnswer(alice.id, conv.id, next)).toBe(true);

      // A reservation that ran out can't start.
      await query("UPDATE conversations SET answer_expires_at = now() - interval '1 second' WHERE id = $1", [conv.id]);
      expect(await startAnswer(alice.id, conv.id, next)).toBe(false);
    });

    it("keeps a worker from saving while another holds the lock, then refuses it once the reservation is taken over", async () => {
      const conv = await createConversation(alice.id);
      const first = randomUUID();
      await reserveAnswer(alice.id, conv.id, first, limits);
      await query("UPDATE conversations SET answer_expires_at = now() - interval '1 second' WHERE id = $1", [conv.id]);
      const second = randomUUID();
      // The takeover and the old worker's save race; whichever way they interleave, the old worker never writes.
      const [save, taken] = await Promise.all([
        insertMessage(alice.id, { conversationId: conv.id, role: "assistant", content: "gammelt", reservedBy: first }),
        reserveAnswer(alice.id, conv.id, second, limits),
      ]);
      expect(save).toBeNull();
      expect(taken).toEqual({ ok: true });
      expect((await listMessages(alice.id, conv.id)).messages).toEqual([]);
    });

    it("can't be taken on another user's conversation", async () => {
      const conv = await createConversation(alice.id);
      expect(await reserveAnswer(bob.id, conv.id, randomUUID(), limits)).toEqual({ ok: false, reason: "not_found" });
      expect((await getConversation(alice.id, conv.id))?.answering).toBe(false);
    });

    it("limits a user's active answers across conversations, and frees a place on release", async () => {
      const frank = await createTestUser();
      const grace = await createTestUser();
      try {
        const [a, b, c] = await Promise.all([1, 2, 3].map(() => createConversation(frank.id)));
        const own = { ttlMs: 60_000, perUser: 2, everyone: 1_000 };
        const first = randomUUID();
        expect(await reserveAnswer(frank.id, a.id, first, own)).toEqual({ ok: true });
        expect(await reserveAnswer(frank.id, b.id, randomUUID(), own)).toEqual({ ok: true });
        expect(await reserveAnswer(frank.id, c.id, randomUUID(), own)).toEqual({ ok: false, reason: "user_limit" });
        // Another user isn't held back by Frank's answers.
        const conv = await createConversation(grace.id);
        expect(await reserveAnswer(grace.id, conv.id, randomUUID(), own)).toEqual({ ok: true });

        await releaseAnswer(frank.id, a.id, first);
        expect(await reserveAnswer(frank.id, c.id, randomUUID(), own)).toEqual({ ok: true });
      } finally {
        await frank.cleanup();
        await grace.cleanup();
      }
    });

    it("limits the answers running on the whole server, also when attempts race", async () => {
      const users = await Promise.all([1, 2, 3, 4, 5, 6].map(() => createTestUser()));
      try {
        const conversations = await Promise.all(users.map((u) => createConversation(u.id)));
        // Reservations by other users in the database count too, so the limit is relative to what is there now. Other
        // test files reserve and release meanwhile: an attempt during which theirs changed is let go and made again.
        const others = async () =>
          Number(
            (
              await query<{ n: string }>(
                "SELECT count(*) AS n FROM conversations WHERE answer_request_id IS NOT NULL AND answer_expires_at > now() AND user_id <> ALL($1)",
                [users.map((u) => u.id)]
              )
            )[0].n
          );
        const room = 3;
        let results: Awaited<ReturnType<typeof reserveAnswer>>[] = [];
        for (let attempt = 0; attempt < 10; attempt++) {
          const n = await others();
          const own = { ttlMs: 60_000, perUser: 5, everyone: n + room };
          const ids = users.map(() => randomUUID());
          results = await Promise.all(users.map((u, i) => reserveAnswer(u.id, conversations[i].id, ids[i], own)));
          if ((await others()) === n) break;
          await Promise.all(users.map((u, i) => releaseAnswer(u.id, conversations[i].id, ids[i])));
        }
        expect(results.filter((r) => r.ok)).toHaveLength(room);
        expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "global_limit")).toBe(true);
      } finally {
        await Promise.all(users.map((u) => u.cleanup()));
      }
    });
  });
});
