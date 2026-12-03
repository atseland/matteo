import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createConversation, insertMessage, markAnswerStopped, recentMessages, releaseAnswer, reserveAnswer } from "@/lib/repo/conversations";
import type { PracticeOfferUi } from "@/lib/ui-types";
import { createTestUser, hasDatabase } from "@/test/db";
import { emptyBoard } from "../state";
import { practiceTask, savePracticeTasks, type StoredPracticeTask } from "./store";

const OFFER = "5a0c2b8e-3f1d-4c7a-9e6b-1d2f3a4b5c6d";
const task = (key: string): StoredPracticeTask => ({
  state: { ...emptyBoard(), version: 5 },
  secrets: { gaps: { l: { fasit: "x^2*e^x", line: "r.3", field: "r", key: "k", final: true } } },
  step: { id: "6b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e", version: 5, n: 1, si: "", colours: [], ops: [] },
  ui: { kind: "oving", template: "produkt-exp", level: 1, key, task: "Deriver.", block: "[Ny oppgave: …]" },
});

describe.skipIf(!hasDatabase)("the practice tasks behind an offer (Postgres)", () => {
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

  it("keeps each choice's task as code made it, for the board it was made for", async () => {
    const conversation = (await createConversation(alice.id)).id;
    expect(await savePracticeTasks(alice.id, conversation, OFFER, 4, { lignende: task("a"), vanskeligere: task("b") })).toBe(true);
    expect(await practiceTask(alice.id, conversation, OFFER, "lignende", 4)).toEqual(task("a"));
    expect((await practiceTask(alice.id, conversation, OFFER, "vanskeligere", 4))?.ui.key).toBe("b");
    // The board has moved on: the task no longer holds.
    expect(await practiceTask(alice.id, conversation, OFFER, "lignende", 5)).toBeNull();
    // A new offer replaces the one before it.
    const next = "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
    await savePracticeTasks(alice.id, conversation, next, 6, { lignende: task("c") });
    expect(await practiceTask(alice.id, conversation, OFFER, "lignende", 4)).toBeNull();
    expect((await practiceTask(alice.id, conversation, next, "lignende", 6))?.ui.key).toBe("c");
  });

  it("never reads or writes another user's conversation", async () => {
    const conversation = (await createConversation(alice.id)).id;
    await savePracticeTasks(alice.id, conversation, OFFER, 4, { lignende: task("a") });
    expect(await practiceTask(bob.id, conversation, OFFER, "lignende", 4)).toBeNull();
    expect(await savePracticeTasks(bob.id, conversation, OFFER, 4, { lignende: task("x") })).toBe(false);
    expect((await practiceTask(alice.id, conversation, OFFER, "lignende", 4))?.ui.key).toBe("a");
  });

  describe("kept with the answer that offers them", () => {
    const offer = (version: number): PracticeOfferUi => ({ kind: "ovelse", id: randomUUID(), template: "produkt-exp", level: 1, options: ["lignende"], version });

    /** The tutor's answer saved under its reservation, with an offer for the board's `version` (0: no board yet). */
    async function answer(made: PracticeOfferUi, { stop = false } = {}) {
      const conversation = (await createConversation(alice.id)).id;
      const requestId = randomUUID();
      expect((await reserveAnswer(alice.id, conversation, requestId)).ok).toBe(true);
      if (stop) await markAnswerStopped(alice.id, conversation);
      const saved = await insertMessage(alice.id, {
        conversationId: conversation,
        role: "assistant",
        content: "Riktig.",
        ui: [made],
        reservedBy: requestId,
        practice: { offer: made, tasks: { lignende: task("a") } },
      });
      await releaseAnswer(alice.id, conversation, requestId);
      const [latest] = await recentMessages(alice.id, conversation, 1);
      return { saved, ui: latest?.ui, kept: await practiceTask(alice.id, conversation, made.id, "lignende", made.version) };
    }

    it("are written in the answer's own transaction: the offer and its tasks together", async () => {
      const made = offer(0);
      const { saved, ui, kept } = await answer(made);
      expect(saved).toEqual(expect.any(String));
      expect(ui).toEqual([made]);
      expect(kept).toEqual(task("a"));
    });

    it("are left out, offer and tasks, when the answer was stopped or the board has moved on", async () => {
      for (const run of [await answer(offer(0), { stop: true }), await answer(offer(9))]) {
        expect(run.saved).toEqual(expect.any(String));
        expect(run.ui).toEqual([]);
        expect(run.kept).toBeNull();
      }
    });
  });
});
