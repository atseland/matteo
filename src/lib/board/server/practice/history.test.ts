import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createConversation, insertMessage } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import type { PracticeTaskUi } from "@/lib/ui-types";
import { practiceHistory, rightInARow } from "./history";

const task: PracticeTaskUi = { kind: "oving", template: "produkt-exp", level: 1, key: "x^3*e^x", task: "Deriver $f(x)=x^{3}e^{x}$.", block: "[Ny oppgave: …]" };

describe("right answers in a row", () => {
  it("counts the right answers at the end, and a wrong or undecided one breaks the run", () => {
    expect(rightInARow([])).toBe(0);
    expect(rightInARow(["ok", "ok"])).toBe(2);
    expect(rightInARow(["ok", "feil", "ok"])).toBe(1);
    expect(rightInARow(["ok", "ok", "uavklart"])).toBe(0);
  });
});

describe.skipIf(!hasDatabase)("a conversation's practice history (Postgres)", () => {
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

  it("reads the practice tasks and the gap answers' verdicts, in order, from the student's messages", async () => {
    const conversation = (await createConversation(alice.id)).id;
    const gap = (verdict: "ok" | "feil") => ({ kind: "luke" as const, gap: "l", answer: "x", latex: "x", verdict });
    await insertMessage(alice.id, { conversationId: conversation, role: "user", content: "Svaret mitt i luka: x", ui: [gap("feil")] });
    await insertMessage(alice.id, { conversationId: conversation, role: "user", content: "Svaret mitt i luka: x", ui: [gap("ok")] });
    // Only the student's messages count: an answer can't add a task or a verdict.
    await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: "Bra.", ui: [{ ...task, key: "fra-svaret" }] });
    await insertMessage(alice.id, { conversationId: conversation, role: "user", content: "Prøv en lignende", ui: [task] });
    await insertMessage(alice.id, { conversationId: conversation, role: "user", content: "Svaret mitt i luka: x", ui: [gap("ok")] });
    const history = await practiceHistory(alice.id, conversation);
    expect(history.tasks.map((t) => t.key)).toEqual(["x^3*e^x"]);
    expect(history.verdicts).toEqual(["feil", "ok", "ok"]);
  });

  it("never reads another user's conversation", async () => {
    const conversation = (await createConversation(alice.id)).id;
    await insertMessage(alice.id, { conversationId: conversation, role: "user", content: "Prøv en lignende", ui: [task] });
    expect(await practiceHistory(bob.id, conversation)).toEqual({ tasks: [], verdicts: [] });
    expect((await practiceHistory(alice.id, conversation)).tasks).toHaveLength(1);
  });
});
