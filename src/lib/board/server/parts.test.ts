import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createModels, type Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { createConversation, insertMessage, releaseAnswer, reserveAnswer } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";
import { applyOps, EMPTY_VIEW, type BoardStep } from "../stream";
import { openBoardSession } from "./extension";
import { giacCas } from "./giac";
import { boardHistory, stepsOfMessages } from "./history";
import { boardSteps, loadBoard, postgresBoardStore } from "./store";

/** Two steps: the first written as it streams (three parts), the second a new sub-goal the board stops before. */
const ANSWER = [
  `{"overskrift":"Nærm deg x = 2","si":"Grafen har et hull i x = 2.","gjør":[{"type":"graf","id":"g","x":[0,4]},{"type":"funksjon","id":"f","uttrykk":"(x^2-4)/(x-2)"},{"type":"hull","id":"H","kurve":"f","x":2}]}`,
  `{"overskrift":"Les av","si":"Hvilket tall nærmer f(x) seg?","gjør":[{"type":"uthev","mål":"g"}],"valg":["Et bestemt tall","Vet ikke"]}`,
].join("\n");

const question: Message[] = [{ role: "user", content: "Hva er grenseverdien?", timestamp: 0 }];

describe.skipIf(!hasDatabase || !existsSync(giacPath()))("a step stored in parts (Postgres, real Giac)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await casEval("1+1");
    alice = await createTestUser();
    bob = await createTestUser();
  }, 60_000);

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
    getGiac().close();
  });

  it("stores each part before it is sent, replays to the stored board, and stops before the next sub-goal only", async () => {
    const conversation = (await createConversation(alice.id)).id;
    const answer = randomUUID();
    expect((await reserveAnswer(alice.id, conversation, answer, { ttlMs: 600_000, perUser: 100, everyone: 1000 })).ok).toBe(true);
    const faux = fauxProvider({ tokensPerSecond: 0, tokenSize: { min: 1, max: 1 } });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage(ANSWER)]);
    const sent: BoardStep[] = [];
    const order: string[] = [];
    const store = postgresBoardStore(alice.id, conversation);
    const board = await loadBoard(alice.id, conversation);
    const open = openBoardSession({
      userId: alice.id,
      conversationId: conversation,
      board,
      emit: (event) => {
        sent.push(event.step);
        order.push(`sent ${event.step.version}`);
      },
      deps: {
        cas: giacCas(),
        store: { saveStep: (input) => store.saveStep(input).then((ok) => (order.push(`stored ${input.step.version}`), ok)) },
        answerId: answer,
        startedAt: performance.now(),
      },
    });
    let text = "";
    await runTutorTurn({ models, model: faux.getModel(), systemPrompt: "system", messages: question, onText: (d) => (text += d), extensions: [open.session] });
    await open.extension.settled();
    expect(open.extension.stats().reasons).toEqual([]);
    expect(sent.map((s) => [s.version, s.n, s.part ?? null])).toEqual([
      [1, 1, 1],
      [2, 1, 2],
      [3, 1, 3],
      [4, 2, null],
    ]);
    const message = await insertMessage(alice.id, { conversationId: conversation, role: "assistant", content: text, reservedBy: answer, boardAnswer: true });
    expect(message).toBeTruthy();
    await releaseAnswer(alice.id, conversation, answer);
    // Each part is stored before it is sent.
    expect(order).toEqual([1, 2, 3, 4].flatMap((v) => [`stored ${v}`, `sent ${v}`]));

    // The stored steps are the steps sent, with their ids, and replay to the stored board.
    const stored = await boardSteps(alice.id, conversation);
    expect(stored.map((s) => s.id)).toEqual(sent.map((s) => s.id));
    expect(stored.map((s) => s.part ?? null)).toEqual([1, 2, 3, null]);
    let view = EMPTY_VIEW;
    for (const s of stored) view = applyOps(view, s.ops);
    const history = await boardHistory(alice.id, conversation);
    expect(view).toEqual(history.view);
    expect(history.stepId).toBe(sent[3].id);
    // What each step said is known with its part, so a reload finds where a step starts.
    const said = await stepsOfMessages(alice.id, conversation, [message!]);
    expect(said.map((s) => [s.version, s.n, s.part ?? null])).toEqual([
      [1, 1, 1],
      [2, 1, 2],
      [3, 1, 3],
      [4, 2, null],
    ]);
    // A reload stops before the new sub-goal (the second step), never inside the first step's parts.
    expect(history.resume).toMatchObject({ from: 3, stepId: sent[2].id });
    expect(history.resume?.steps.map((s) => s.version)).toEqual([4]);

    // Another user gets nothing of it.
    expect(await boardSteps(bob.id, conversation)).toEqual([]);
    expect((await boardHistory(bob.id, conversation)).steps).toEqual([]);
  }, 60_000);
});
