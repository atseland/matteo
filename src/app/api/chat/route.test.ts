import { afterEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { DEMO_DAILY_LIMIT } from "@/lib/ai/demo";
import { AI_NOT_CONNECTED, ALREADY_SENT, DEMO_USED_UP } from "@/lib/chat-types";
import { createConversation, hasImageMessage, insertMessage, listMessages, reserveAnswer } from "@/lib/repo/conversations";
import { insertImage } from "@/lib/repo/images";
import { windowStart } from "@/lib/rate-limit";
import { createTestUser, hasDatabase } from "@/test/db";
import { boardView, emptyBoard } from "@/lib/board/server/state";
import { openGaps } from "@/lib/board/gap-reading";
import { readingStep } from "@/lib/board/server/student-work";
import { loadBoard } from "@/lib/board/server/store";
import { executeStep } from "@/lib/board/server/executor";
import { emptySecrets } from "@/lib/board/server/state";
import { parseStep } from "@/lib/board/lang";
import { casEval } from "@/lib/cas/giac";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

// Counts the board's CAS calls the route makes; the calls go to the real Giac.
const giacCalls = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/board/server/giac", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/board/server/giac")>();
  return {
    giacCas: (options: Parameters<typeof real.giacCas>[0] = {}) => {
      const cas = real.giacCas(options);
      return ((expr) => {
        giacCalls.calls++;
        return cas(expr);
      }) as ReturnType<typeof real.giacCas>;
    },
  };
});

// Records whether the route started a search (the calls go to the real one).
const searches = vi.hoisted(() => ({ started: 0 }));
vi.mock("@/lib/rag/turn-retrieval", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/rag/turn-retrieval")>();
  return {
    ...real,
    retrieveForTurn: (...args: Parameters<typeof real.retrieveForTurn>) => {
      searches.started++;
      return real.retrieveForTurn(...args);
    },
  };
});

// Work after the response runs at once, outside Next's request scope.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: Promise<unknown> | (() => unknown)) => {
    void Promise.resolve()
      .then(() => (typeof task === "function" ? task() : task))
      .catch(() => {});
  },
}));

// What the board's session is opened with: whether code vouches for a gap answered right with this message.
const boardSessions = vi.hoisted(() => ({
  rightGap: [] as (string | undefined)[],
  last: null as Parameters<typeof import("@/lib/board/server/extension").openBoardSession>[0] | null,
}));
vi.mock("@/lib/board/server/extension", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/board/server/extension")>();
  return {
    ...actual,
    openBoardSession: (input: Parameters<typeof actual.openBoardSession>[0]) => {
      boardSessions.rightGap.push(input.deps.rightGap);
      boardSessions.last = input;
      return actual.openBoardSession(input);
    },
  };
});

// The tutor's own turn is not what these tests are about: it ends at once, without a model (or, with `empty`, ends
// without a word, as when every sentence was refused; with `draws`, the board stores and shows a step first, with no
// word said, as when its only sentence is a question left out).
const tutorTurn = vi.hoisted(() => ({ empty: false, draws: false }));
vi.mock("@/lib/ai/tutor-turn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tutor-turn")>()),
  runTutorTurn: async () => {
    if (tutorTurn.empty) return { casCalls: 0, usage: { input: 0, output: 0, cacheRead: 0, reasoning: 0, cost: 0, turns: 1 } };
    const board = boardSessions.last;
    if (tutorTurn.draws && board) {
      const { board: state, secrets } = board.board;
      const next = { ...structuredClone(state), version: state.version + 1 };
      const step = { id: crypto.randomUUID(), version: next.version, n: 1, si: "", colours: [], ops: [] };
      if (!(await board.deps.store.saveStep({ fromVersion: state.version, state: next, secrets, answerId: board.deps.answerId, step }))) throw new Error("not saved");
      board.emit({ type: "step", step, complete: true });
    }
    throw new Error("no model in this test");
  },
}));

import { POST } from "./route";

function send(userId: string, conversationId: string, imageId: string) {
  session.user = { id: userId, email: "", name: "" };
  const message = { role: "user", parts: [{ type: "data-image", data: imageId }] };
  return POST(new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId, message }) }));
}

describe.skipIf(!hasDatabase)("POST /api/chat with a photo that already arrived", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];

  async function studentWithSentPhoto() {
    const user = await createTestUser();
    users.push(user);
    const conversation = await createConversation(user.id);
    const image = await insertImage(user.id, "image/jpeg", Buffer.from("x"), { userBytes: 1000, totalBytes: 1e12 });
    if (!image.ok) throw new Error(image.reason);
    await insertMessage(user.id, { conversationId: conversation.id, role: "user", content: "Se her", imageId: image.id });
    return { id: user.id, conversationId: conversation.id, imageId: image.id };
  }

  afterEach(async () => {
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = $1", [`chat:${user.id}`]);
      await user.cleanup();
    }
  });

  it("saves nothing more and says the photo is sent, also while it is being answered", async () => {
    const alice = await studentWithSentPhoto();
    for (const answering of [false, true]) {
      if (answering) await reserveAnswer(alice.id, alice.conversationId, crypto.randomUUID());
      const res = await send(alice.id, alice.conversationId, alice.imageId);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe(ALREADY_SENT);
    }
    expect((await listMessages(alice.id, alice.conversationId)).messages).toHaveLength(1);
  });

  it("tells another student nothing about the photo", async () => {
    const alice = await studentWithSentPhoto();
    const bob = await studentWithSentPhoto();
    expect(await hasImageMessage(alice.id, alice.conversationId, alice.imageId)).toBe(true);
    expect(await hasImageMessage(bob.id, alice.conversationId, alice.imageId)).toBe(false);
    expect((await send(bob.id, alice.conversationId, alice.imageId)).status).toBe(404);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat with a pointer at another student's graph", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  afterEach(async () => {
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = $1", [`chat:${user.id}`]);
      await user.cleanup();
    }
  });

  it("turns it down and saves nothing", async () => {
    const alice = await createTestUser();
    const bob = await createTestUser();
    users.push(alice, bob);
    const hers = await createConversation(alice.id);
    const his = await createConversation(bob.id);
    const figure = { kind: "figure" as const, id: "g1", x: [0, 1] as [number, number], y: [0, 1] as [number, number], curves: [{ label: "f", expression: "x", segments: [] }], points: [], lines: [] };
    const message = await insertMessage(alice.id, { conversationId: hers.id, role: "assistant", content: "[[figur:g1]]", ui: [figure] });
    session.user = { id: bob.id, email: "", name: "" };
    const pointer = { kind: "pointer", target: "curve", figure: "g1", label: "f", message };
    const parts = [{ type: "data-pointer", data: pointer }, { type: "text", text: "Hva er dette?" }];
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: his.id, message: { role: "user", parts } }) })
    );
    expect(res.status).toBe(400);
    expect((await listMessages(bob.id, his.id)).messages).toHaveLength(0);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat when today's demo answers are used up", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
    await user.cleanup();
  });

  it("says which limit it was, and saves nothing", async () => {
    // The key is never used: the question is turned down before any model is called.
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, to_timestamp($2 / 1000.0), $3)", [
      `demo:${user.id}`,
      windowStart(Date.now(), 24 * 60 * 60 * 1000),
      DEMO_DAILY_LIMIT,
    ]);
    session.user = { id: user.id, email: "", name: "" };
    const message = { role: "user", parts: [{ type: "text", text: "Hva gjør jeg nå?" }] };
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation.id, message }) })
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: DEMO_USED_UP, demo: { scope: "student", limit: DEMO_DAILY_LIMIT, guest: false } });
    expect((await listMessages(user.id, conversation.id)).messages).toHaveLength(0);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat with the board v2, turned away before it is admitted", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
    await user.cleanup();
  });

  it("sends nothing to the search when today's demo answers are used up", async () => {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, to_timestamp($2 / 1000.0), $3)", [
      `demo:${user.id}`,
      windowStart(Date.now(), 24 * 60 * 60 * 1000),
      DEMO_DAILY_LIMIT,
    ]);
    session.user = { id: user.id, email: "", name: "" };
    searches.started = 0;
    const message = { role: "user", parts: [{ type: "text", text: "Hvordan bruker jeg kjerneregelen?" }] };
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation.id, message }) })
    );
    expect(res.status).toBe(429);
    expect(searches.started).toBe(0);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat without the board v2", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = $1", [`chat:${user.id}`]);
    await user.cleanup();
  });

  it("ignores a gap's answer part, as it ignores any part it doesn't know", async () => {
    vi.stubEnv("TAVLE_V2", "");
    vi.stubEnv("TUTOR_DEMO", "");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    session.user = { id: user.id, email: "", name: "" };
    const message = { role: "user", parts: [{ type: "data-luke", data: { gap: "l", answer: "2*x", key: "k", version: 1, step: null, text: "2x" } }, { type: "text", text: "Hva gjør jeg nå?" }] };
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation.id, message }) })
    );
    // The text goes on as on main: here to «connect an AI», since this student has none.
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe(AI_NOT_CONNECTED);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat with an answer in a gap that isn't open", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
    await user.cleanup();
  });

  it("turns it away before any of the demo's answers is spent, and saves nothing", async () => {
    // The key is never used: the answer is turned down before any model is called.
    vi.stubEnv("TAVLE_V2", "1");
    // Other tests hold answers meanwhile; the cap on answers at once isn't what this is about.
    vi.stubEnv("TUTOR_MAX_ACTIVE_ANSWERS", "1000");
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    session.user = { id: user.id, email: "", name: "" };
    // The student's own count goes up with the shared one whenever an answer is taken (takeDemoAnswer); the shared
    // count is also moved by other tests running meanwhile, so the student's is the one read.
    const spent = async () => (await query<{ n: number }>("SELECT coalesce(sum(count), 0)::int AS n FROM rate_limits WHERE key = $1", [`demo:${user.id}`]))[0].n;
    const before = await spent();
    const message = { role: "user", parts: [{ type: "data-luke", data: { gap: "l", answer: "2*x", key: "old", version: 0, step: null, text: "2x" } }] };
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation.id, message }) })
    );
    expect(res.status).toBe(400);
    expect(await spent()).toBe(before);
    expect((await listMessages(user.id, conversation.id)).messages).toHaveLength(0);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat approving the reading of a photo", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
      await user.cleanup();
    }
  });

  /** A student whose photo was read: the sheet stands on the board, confirmed or not. */
  async function withSheet(confirmed: boolean) {
    const user = await createTestUser();
    users.push(user);
    const conversation = await createConversation(user.id);
    const shown = readingStep(emptyBoard(), ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"]);
    const state = structuredClone(shown!.state);
    const sheet = state.fields[0];
    if (sheet.kind === "elevarbeid") sheet.confirmed = confirmed;
    await query(`INSERT INTO board_states (conversation_id, user_id, version, state, secrets) VALUES ($1, $2, $3, $4, '{}')`, [
      conversation.id,
      user.id,
      state.version,
      JSON.stringify(state),
    ]);
    return { user, conversation: conversation.id, reading: shown!.step.id };
  }

  function approve(userId: string, conversationId: string, reading: string, lines = ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"]) {
    session.user = { id: userId, email: "", name: "" };
    const message = { role: "user", parts: [{ type: "data-avlesning", data: { field: "ark", reading, lines } }] };
    return POST(new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId, message }) }));
  }

  function demo() {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("TUTOR_MAX_ACTIVE_ANSWERS", "1000");
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
  }

  it("never reaches another student's sheet", async () => {
    demo();
    const alice = await withSheet(false);
    const bob = await createTestUser();
    users.push(bob);
    expect((await approve(bob.id, alice.conversation, alice.reading)).status).toBe(404);
    expect((await listMessages(alice.user.id, alice.conversation)).messages).toHaveLength(0);
    const [board] = await query<{ version: number }>(`SELECT version FROM board_states WHERE conversation_id = $1`, [alice.conversation]);
    expect(board.version).toBe(1);
  });

  it("turns away a reading that is already confirmed, before any of the demo's answers is spent", async () => {
    demo();
    const { user, conversation, reading } = await withSheet(true);
    const res = await approve(user.id, conversation, reading);
    expect(res.status).toBe(409);
    expect((await listMessages(user.id, conversation)).messages).toHaveLength(0);
    expect((await query(`SELECT 1 FROM rate_limits WHERE key = $1`, [`demo:${user.id}`])).length).toBe(0);
  });

  it("turns away a line of characters that can't be stored, before any of the demo's answers is spent", async () => {
    demo();
    const { user, conversation, reading } = await withSheet(false);
    const res = await approve(user.id, conversation, reading, ["f(x)=x^2*e^x", "\u0000"]);
    expect(res.status).toBe(400);
    expect((await listMessages(user.id, conversation)).messages).toHaveLength(0);
    expect((await query(`SELECT 1 FROM rate_limits WHERE key = $1`, [`demo:${user.id}`])).length).toBe(0);
  });

  it("turns away an approval of another reading (a tab showing an older photo), before any of the demo's answers is spent", async () => {
    demo();
    const { user, conversation } = await withSheet(false);
    const res = await approve(user.id, conversation, crypto.randomUUID());
    expect(res.status).toBe(409);
    expect((await listMessages(user.id, conversation)).messages).toHaveLength(0);
    expect((await query(`SELECT 1 FROM rate_limits WHERE key = $1`, [`demo:${user.id}`])).length).toBe(0);
    const [board] = await query<{ version: number }>(`SELECT version FROM board_states WHERE conversation_id = $1`, [conversation]);
    expect(board.version).toBe(1);
  });
});

describe.skipIf(!hasDatabase)("POST /api/chat with an answer in an open gap when the demo is used up", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
    await user.cleanup();
  });

  it("is turned away before the CAS checks the answer", async () => {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("TUTOR_MAX_ACTIVE_ANSWERS", "1000");
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    // A board with the gap f'(x) = □ open, as the tutor's step left it.
    const step = parseStep({ si: "Hva blir den deriverte?", gjør: [{ type: "utregning", id: "r", linjer: ["f(x)=x^2"] }, { type: "luke", id: "l", i: "r", uttrykk: "f'(x)=□", fasit: "2*x" }] });
    if (!step.ok) throw new Error(step.message);
    const cas = async (expr: string) => {
      const res = await casEval(expr);
      return res.ok ? { ok: true as const, output: res.output } : { ok: false as const, message: res.message };
    };
    const shown = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    if (!shown.ok) throw new Error(shown.message);
    await query(`INSERT INTO board_states (conversation_id, user_id, version, state, secrets) VALUES ($1, $2, $3, $4, $5)`, [
      conversation.id,
      user.id,
      shown.state.version,
      JSON.stringify(shown.state),
      JSON.stringify(shown.secrets),
    ]);
    await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, to_timestamp($2 / 1000.0), $3)", [
      `demo:${user.id}`,
      windowStart(Date.now(), 24 * 60 * 60 * 1000),
      DEMO_DAILY_LIMIT,
    ]);
    session.user = { id: user.id, email: "", name: "" };
    giacCalls.calls = 0;
    const message = { role: "user", parts: [{ type: "data-luke", data: { gap: "l", answer: "2*x", key: shown.secrets.gaps.l.key, version: shown.state.version, step: null, text: "2x" } }] };
    const res = await POST(
      new Request("http://app.test/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation.id, message }) })
    );
    expect(res.status).toBe(429);
    expect(giacCalls.calls).toBe(0);
    expect((await listMessages(user.id, conversation.id)).messages).toHaveLength(0);
  }, 30_000);
});

describe.skipIf(!hasDatabase)("POST /api/chat with an answer to a gap on a board that has moved on", () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
    await user.cleanup();
  });

  /**
   * A board with the gap f'(x) = □ open, made by a saved step, and the student's answer to it as their page showed it:
   * at `version`, made by the step `step` (the stored step's id, or another). `later`: a step the tutor saved after it
   * (behind a «Neste» stop the page waits at). `line`: the gap's line as the page read it, if not as stored. `final`:
   * the gap is the task's answer (svar). `stop`: the later step is the same answer's next sub-goal, a «Neste» stop.
   * `gapLater`: the gap is made by the later step (behind the stop), not the first: the page answers it at the stop.
   */
  async function answer(
    version: (stored: number) => number,
    madeBy: (stored: string) => string = (id) => id,
    {
      later,
      line,
      given = "2*x",
      final,
      stop,
      gapLater,
    }: { later?: unknown; line?: string; given?: string; final?: boolean; stop?: boolean; gapLater?: boolean } = {}
  ) {
    vi.stubEnv("TAVLE_V2", "1");
    vi.stubEnv("TUTOR_MAX_ACTIVE_ANSWERS", "1000");
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    user = await createTestUser();
    const conversation = await createConversation(user.id);
    const gap = { type: "luke", id: "l", i: "r", uttrykk: "f'(x)=□", fasit: "2*x", ...(final ? { svar: true } : {}) };
    const step = parseStep({
      si: "Hva blir den deriverte?",
      gjør: [{ type: "utregning", id: "r", linjer: ["f(x)=x^2"] }, ...(gapLater ? [] : [gap])],
    });
    if (!step.ok) throw new Error(step.message);
    const cas = async (expr: string) => {
      const res = await casEval(expr);
      return res.ok ? { ok: true as const, output: res.output } : { ok: false as const, message: res.message };
    };
    const shown = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    if (!shown.ok) throw new Error(shown.message);
    await query(`INSERT INTO board_states (conversation_id, user_id, version, state, secrets) VALUES ($1, $2, $3, $4, $5)`, [
      conversation.id,
      user.id,
      shown.state.version,
      JSON.stringify(shown.state),
      JSON.stringify(shown.secrets),
    ]);
    const said = await insertMessage(user.id, { conversationId: conversation.id, role: "assistant", content: "Hva blir den deriverte?" });
    if (!said) throw new Error("the tutor's message was not saved");
    const [made] = await query<{ id: string; answer_id: string }>(
      `INSERT INTO board_steps (conversation_id, message_id, answer_id, n, version, step, state, secrets)
       VALUES ($1, $2, gen_random_uuid(), 1, $3, $4, $5, $6) RETURNING id, answer_id`,
      [conversation.id, said, shown.state.version, JSON.stringify(step.step), JSON.stringify(shown.state), JSON.stringify(shown.secrets)]
    );
    let [gapShown] = openGaps(boardView(shown.state));
    let gapKey = shown.secrets.gaps.l?.key;
    if (later) {
      // The tutor's next sub-goal, saved behind the stop: the board stored is a version ahead of the page.
      const next = parseStep(gapLater ? { ...(later as object), gjør: [...(later as { gjør: unknown[] }).gjør, gap] } : later);
      if (!next.ok) throw new Error(next.message);
      const after = await executeStep(shown.state, shown.secrets, next.step, cas, { earlier: [step.step], n: 2 });
      if (!after.ok) throw new Error(after.message);
      if (gapLater) {
        [gapShown] = openGaps(boardView(after.state));
        gapKey = after.secrets.gaps.l.key;
      }
      // A stop is the same answer's next part (n > 1) with a heading; otherwise a later answer of its own.
      const said2 = stop ? said : await insertMessage(user.id, { conversationId: conversation.id, role: "assistant", content: "Neste delmål." });
      await query(
        `INSERT INTO board_steps (conversation_id, message_id, answer_id, n, version, step, state, secrets)
         VALUES ($1, $2, COALESCE($7::uuid, gen_random_uuid()), $8, $3, $4, $5, $6)`,
        [
          conversation.id,
          said2,
          after.state.version,
          JSON.stringify({ ...next.step, ...(stop ? { n: 2, overskrift: "Deriver kjernen" } : {}) }),
          JSON.stringify(after.state),
          JSON.stringify(after.secrets),
          stop ? made.answer_id : null,
          stop ? 2 : 1,
        ]
      );
      await query(`UPDATE board_states SET version = $2, state = $3, secrets = $4 WHERE conversation_id = $1`, [
        conversation.id,
        after.state.version,
        JSON.stringify(after.state),
        JSON.stringify(after.secrets),
      ]);
    }
    session.user = { id: user.id, email: "", name: "" };
    giacCalls.calls = 0;
    boardSessions.rightGap = [];
    const data = {
      gap: "l",
      answer: given,
      key: gapKey,
      version: version(shown.state.version),
      step: madeBy(made.id),
      source: line ?? gapShown.source,
      lhs: gapShown.lhs,
      text: given.replace("*", ""),
    };
    const res = await POST(
      new Request("http://app.test/api/chat", {
        method: "POST",
        body: JSON.stringify({ conversationId: conversation.id, message: { role: "user", parts: [{ type: "data-luke", data }] } }),
      })
    );
    // The answer runs to its end (the tutor's turn fails at once here).
    const body = await res.text();
    const [board] = await query<{ version: number }>(`SELECT version FROM board_states WHERE conversation_id = $1`, [conversation.id]);
    const messages = (await listMessages(user.id, conversation.id)).messages;
    const message = messages.find((m) => m.role === "user")!;
    const reply = messages.filter((m) => m.role === "assistant").at(-1)!;
    const kept = await loadBoard(user.id, conversation.id);
    return { res, stored: shown.state.version, board: board.version, message, reply, kept, body };
  }

  it("grades the answer on the board the student saw", async () => {
    const { res, stored, board, message } = await answer((v) => v);
    expect(res.status).toBe(200);
    expect(board).toBe(stored + 1);
    expect(message.ui).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "ok" })]));
    // Code's check backs the tutor's «Riktig!» about this gap (and only this gap).
    expect(boardSessions.rightGap).toEqual(["l"]);
    // Not the task's answer: a step on the way, as graded, so the roles held stay held in the reply.
    expect(boardSessions.last?.deps.onTheWay).toBe(true);
  }, 30_000);

  it("tells the turn a right answer was the task's own, not one on the way", async () => {
    const { res } = await answer((v) => v, undefined, { final: true });
    expect(res.status).toBe(200);
    expect(boardSessions.last?.deps.onTheWay).toBe(false);
  }, 30_000);

  // The page waits at «Neste» (v), while the steps behind the stop are stored (v + 1): the gap is the same.
  const behindStop = { si: "Så ser vi på regelen.", gjør: [{ type: "utregning", id: "s", linjer: ["g(x)=x^3"] }] };

  it("grades the answer at a «Neste» stop, with the tutor's later steps stored behind it", async () => {
    const { res, stored, board, message } = await answer((v) => v, undefined, { later: behindStop });
    expect(res.status).toBe(200);
    expect(board).toBe(stored + 2);
    expect(message.ui).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "ok" })]));
    expect(boardSessions.rightGap).toEqual(["l"]);
  }, 30_000);

  it("takes the steps behind the stop away when the task's answer is given right there, as a reload shows it", async () => {
    const { res, stored, board, message, kept, body } = await answer((v) => v, undefined, { later: behindStop, final: true, stop: true });
    // The page hears it first, to drop what it queued behind the stop.
    expect(body).toMatch(/"type":"data-vurdert","data":\{[^}]*"verdict":"ok"[^}]*"dropped":\{"from":\d+,"to":\d+\}/);
    expect(res.status).toBe(200);
    // The queued sub-goal (v + 1) goes, in the one step that writes the answer (v + 2): the board at the stop, answered.
    expect(board).toBe(stored + 2);
    expect(kept.board.fields.map((f) => f.id)).toEqual(["r"]);
    expect(Object.keys(kept.secrets.gaps)).toEqual(["l"]);
    expect(kept.secrets.gaps.l.answered).toBe(true);
    const lines = kept.board.fields[0].kind === "utregning" ? kept.board.fields[0].lines : [];
    expect(lines.at(-1)).toMatchObject({ role: "elev", check: "ok" });
    expect(message.ui).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "ok", closed: true, dropped: { from: stored + 1, to: stored + 1 } })])
    );
  }, 30_000);

  it("keeps the steps behind the stop when the gap answered there isn't the task's answer", async () => {
    const { stored, board, message, kept } = await answer((v) => v, undefined, { later: behindStop, stop: true });
    expect(board).toBe(stored + 2);
    expect(kept.board.fields.map((f) => f.id)).toEqual(["r", "s"]);
    expect(message.ui).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "ok" })]));
    expect(message.ui.find((u: { kind: string }) => u.kind === "luke")).not.toHaveProperty("dropped");
  }, 30_000);

  it("grades the task's answer typed at a «Neste» stop against the gap waiting behind it (E2, smoke 4 run 3)", async () => {
    const { res, stored, board, message, kept, body } = await answer((v) => v, undefined, {
      later: behindStop,
      final: true,
      stop: true,
      gapLater: true,
      given: "f'(x)=2*x",
    });
    expect(res.status).toBe(200);
    expect(body).toMatch(/"type":"data-vurdert","data":\{[^}]*"verdict":"ok"/);
    // The gap is in the steps behind the stop, so they stay (the page plays them), and the answer fills it after them.
    expect(board).toBe(stored + 2);
    expect(kept.secrets.gaps.l.answered).toBe(true);
    expect(message.ui).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "ok", closed: true })]));
    expect(message.ui.find((u: { kind: string }) => u.kind === "luke")).not.toHaveProperty("dropped");
  }, 30_000);

  it("sends it to the tutor ungraded when a later step changed the gap's line", async () => {
    const { res, stored, board, message } = await answer((v) => v, undefined, { later: behindStop, line: "g'(x)=□" });
    expect(res.status).toBe(200);
    expect(giacCalls.calls).toBe(0);
    expect(board).toBe(stored + 1);
    expect(message.content).toBe("2x");
    expect(message.ui.some((u: { kind: string }) => u.kind === "luke")).toBe(false);
  }, 30_000);

  it("never ends a graded answer in an empty turn: code says its own verdict when the tutor says nothing (smoke 2)", async () => {
    tutorTurn.empty = true;
    try {
      const right = await answer((v) => v);
      expect(right.reply.content).toBe("Det stemmer.");
      await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`chat:${user.id}`, `demo:${user.id}`]]);
      await user.cleanup();
      const wrong = await answer((v) => v, undefined, { given: "3*x" });
      expect(wrong.message.ui).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "luke", verdict: "feil" })]));
      expect(wrong.reply.content).toBe("Ikke helt ennå.");
    } finally {
      tutorTurn.empty = false;
    }
  }, 60_000);

  it("keeps the tutor's step when its answer breaks off before it said a word: the step is saved with the answer (review 7, F1)", async () => {
    tutorTurn.draws = true;
    try {
      const { stored, reply, kept } = await answer((v) => v);
      expect(reply?.content).toBe("*[Svaret ble avbrutt.]*");
      // Code's step with the answer, then the tutor's: tied to the message, so the next load keeps it.
      const steps = await query<{ version: number }>(`SELECT version FROM board_steps WHERE message_id = $1`, [reply.id]);
      expect(steps.map((s) => s.version)).toEqual([stored + 2]);
      expect(kept.board.version).toBe(stored + 2);
    } finally {
      tutorTurn.draws = false;
    }
  }, 30_000);

  it("sends it to the tutor ungraded when the board has the same version but another step made it (a rollback)", async () => {
    const { res, stored, board, message } = await answer((v) => v, () => crypto.randomUUID());
    expect(res.status).toBe(200);
    expect(giacCalls.calls).toBe(0);
    expect(board).toBe(stored);
    expect(message.content).toBe("2x");
    expect(message.ui.some((u: { kind: string }) => u.kind === "luke")).toBe(false);
  }, 30_000);

  it("sends it to the tutor as what the student wrote, ungraded, when the board has moved on", async () => {
    const { res, stored, board, message } = await answer((v) => v - 1);
    expect(res.status).toBe(200);
    expect(giacCalls.calls).toBe(0);
    expect(board).toBe(stored);
    expect(message.content).toBe("2x");
    expect(message.ui.some((u: { kind: string }) => u.kind === "luke")).toBe(false);
    // Ungraded, so nothing backs a claim that it is right: the tutor's sentences are checked as usual.
    expect(boardSessions.rightGap).toEqual([undefined]);
  }, 30_000);
});
