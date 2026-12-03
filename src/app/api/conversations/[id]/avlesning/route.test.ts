import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { giacCas } from "@/lib/board/server/giac";
import { emptyBoard } from "@/lib/board/server/state";
import { readingStep } from "@/lib/board/server/student-work";
import { createConversation } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

import { POST } from "./route";

const LINES = ["f(x)=x^2*e^x", "f'(x)=2*x*e^x+x^2*e^x"];

async function check(userId: string, conversationId: string, lines = LINES) {
  session.user = { id: userId, email: "", name: "" };
  return POST(
    new Request(`http://localhost/api/conversations/${conversationId}/avlesning`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field: "ark", lines }),
    }),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

describe.skipIf(!hasDatabase)("POST /api/conversations/[id]/avlesning", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;
  let aliceConversation: string;
  let bobConversation: string;

  beforeAll(async () => {
    alice = await createTestUser();
    bob = await createTestUser();
    aliceConversation = (await createConversation(alice.id)).id;
    bobConversation = (await createConversation(bob.id)).id;
    // Alice's photo was read: the sheet stands on her board, unconfirmed.
    const shown = await readingStep(emptyBoard(), ["f(x)=x^2*e^x", "f'(x)=2*x*e^x"], giacCas());
    await query(`INSERT INTO board_states (conversation_id, user_id, version, state, secrets) VALUES ($1, $2, $3, $4, '{}')`, [
      aliceConversation,
      alice.id,
      shown!.state.version,
      JSON.stringify(shown!.state),
    ]);
  });

  beforeEach(() => vi.stubEnv("TAVLE_V2", "1"));

  afterEach(async () => {
    vi.unstubAllEnvs();
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`avlesning:${alice.id}`, `avlesning:${bob.id}`]]);
  });

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("checks the student's corrected lines on their own board, and stores nothing", async () => {
    const res = await check(alice.id, aliceConversation);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.field).toMatchObject({ kind: "elevarbeid", id: "ark", confirmed: false });
    expect(body.field.lines.map((l: { check: string | null }) => l.check)).toEqual([null, "ok"]);
    expect(body.marks).toEqual([]);
    const [stored] = await query<{ state: { fields: { lines: { source: string }[] }[] } }>(`SELECT state FROM board_states WHERE conversation_id = $1`, [aliceConversation]);
    expect(stored.state.fields[0].lines[1].source).toBe("f'(x)=2*x*e^x");
  });

  it("never reaches another student's board", async () => {
    expect((await check(bob.id, aliceConversation)).status).toBe(404);
    // Bob's own board has no reading to correct.
    expect((await check(bob.id, bobConversation)).status).toBe(409);
  });

  it("turns away lines it won't check, and is not there without the board v2", async () => {
    expect((await check(alice.id, aliceConversation, [])).status).toBe(400);
    vi.stubEnv("TAVLE_V2", "");
    expect((await check(alice.id, aliceConversation)).status).toBe(404);
  });
});
