import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createConversation, insertMessage, reserveAnswer } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { BoardStep } from "../stream";
import { boardHistory } from "./history";
import { emptyBoard, type BoardState } from "./state";
import { saveBoardStep } from "./store";

const oppgave = { kind: "oppgave", id: "o", column: "venstre", text: "Deriver $x^2 e^x$." } as const;
const task: BoardState = { ...emptyBoard(), version: 1, fields: [{ kind: "ferdig", id: "o", view: oppgave }] };
const step: BoardStep = { version: 1, n: 1, si: "Her er oppgaven.", colours: [], ops: [{ op: "felt", field: oppgave }] };
const secrets = { gaps: { l: { fasit: "x^2*e^x", line: "e.3", field: "e" } } };

describe.skipIf(!hasDatabase)("the board history (Postgres)", () => {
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

  it("gives the owner the board and the steps' sentences by message, and never the secrets", async () => {
    const conversation = (await createConversation(alice.id)).id;
    const answer = randomUUID();
    const r = await reserveAnswer(alice.id, conversation, answer, { ttlMs: 600_000, perUser: 100, everyone: 1000 });
    expect(r.ok).toBe(true);
    expect(await saveBoardStep(alice.id, conversation, { fromVersion: 0, state: task, secrets, answerId: answer, step })).toBe(true);
    const message = await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "Her er oppgaven.", reservedBy: answer, boardAnswer: true });

    const history = await boardHistory(alice.id, conversation);
    expect(history.version).toBe(1);
    expect(history.view.fields.map((f) => f.id)).toEqual(["o"]);
    expect(history.steps).toEqual([{ version: 1, n: 1, si: "Her er oppgaven.", colours: [], messageId: message }]);
    expect(JSON.stringify(history)).not.toContain("x^2*e^x");

    // Another user asking for the same conversation gets an empty board and no steps.
    const theirs = await boardHistory(bob.id, conversation);
    expect(theirs).toEqual({ version: 0, view: { fields: [], marks: [], legend: [] }, steps: [] });
  });

  it("gives only the newest steps' sentences, however long the conversation", async () => {
    const conversation = (await createConversation(alice.id)).id;
    const answer = randomUUID();
    expect((await reserveAnswer(alice.id, conversation, answer, { ttlMs: 600_000, perUser: 100, everyone: 1000 })).ok).toBe(true);
    for (let v = 1; v <= 5; v++) {
      const s = { ...step, version: v, si: `Steg ${v}.` };
      expect(await saveBoardStep(alice.id, conversation, { fromVersion: v - 1, state: { ...task, version: v }, secrets, answerId: answer, step: s })).toBe(true);
    }
    const history = await boardHistory(alice.id, conversation, { steps: 3 });
    expect(history.version).toBe(5);
    expect(history.steps.map((s) => s.version)).toEqual([3, 4, 5]);
  });
});
