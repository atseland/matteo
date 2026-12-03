import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createTestUser, hasDatabase } from "@/test/db";
import {
  createDemoModels,
  DEMO_DAILY_LIMIT,
  DEMO_PROVIDER_ID,
  DEMO_TOTAL_DAILY_LIMIT,
  GUEST_TOTAL_DAILY_LIMIT,
  demoAnswersLeft,
  demoEnabled,
  demoUsedUpForEveryone,
  giveBackDemoAnswer,
  takeDemoAnswer,
} from "./demo";

describe("demo tutor", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off unless the owner turns it on and the server has an Opper key", () => {
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("TUTOR_DEMO", "");
    expect(demoEnabled()).toBe(false);
    vi.stubEnv("TUTOR_DEMO", "1");
    expect(demoEnabled()).toBe(true);
    vi.stubEnv("OPPER_API_KEY", "");
    expect(demoEnabled()).toBe(false);
  });

  it("uses the Opper key and no other key on the server", async () => {
    vi.stubEnv("OPPER_API_KEY", "op-test");
    vi.stubEnv("OPENAI_API_KEY", "sk-owner");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-owner");
    const { models, model } = createDemoModels();
    expect(model.provider).toBe(DEMO_PROVIDER_ID);
    expect(await models.getAuth(model)).toMatchObject({ auth: { apiKey: "op-test" } });
    expect(await models.getAuth("openai")).toBeUndefined();
    expect(await models.getAuth("openrouter")).toBeUndefined();
  });
});

describe("demo limits from the environment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("refuses to start with a limit that isn't a whole number, instead of switching the limit off", async () => {
    vi.resetModules();
    vi.stubEnv("TUTOR_DEMO_DAILY_LIMIT", "4o");
    await expect(import("./demo")).rejects.toThrow("TUTOR_DEMO_DAILY_LIMIT");
    vi.resetModules();
    vi.stubEnv("TUTOR_DEMO_DAILY_LIMIT", "");
    vi.stubEnv("TUTOR_DEMO_TOTAL_DAILY_LIMIT", "-5");
    await expect(import("./demo")).rejects.toThrow("TUTOR_DEMO_TOTAL_DAILY_LIMIT");
  });
});

describe.skipIf(!hasDatabase)("demo tutor's daily answers (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [["demo:everyone", "demo:guests"]]);
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterAll(async () => {
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`demo:${alice.id}`, `demo:${bob.id}`, "demo:everyone", "demo:guests"]]);
    await alice.cleanup();
    await bob.cleanup();
  });

  it("counts each student's answers on their own", async () => {
    expect(await demoAnswersLeft(alice.id)).toBe(DEMO_DAILY_LIMIT);
    for (let i = 0; i < DEMO_DAILY_LIMIT; i++) expect((await takeDemoAnswer(alice.id)).allowed).toBe(true);
    expect((await takeDemoAnswer(alice.id)).allowed).toBe(false);
    expect(await demoAnswersLeft(alice.id)).toBe(0);
    // Alice using up her answers leaves Bob's alone, also in what he is told he has left.
    expect(await demoAnswersLeft(bob.id)).toBe(DEMO_DAILY_LIMIT);
    expect((await takeDemoAnswer(bob.id)).allowed).toBe(true);
    expect(await demoAnswersLeft(bob.id)).toBe(DEMO_DAILY_LIMIT - 1);
    expect(await demoAnswersLeft(alice.id)).toBe(0);
  });

  it("stops everyone's demo answers once the day's total is used, whoever signed up", async () => {
    await query("UPDATE rate_limits SET count = $1 WHERE key = 'demo:everyone'", [DEMO_TOTAL_DAILY_LIMIT - 1]);
    expect(await demoUsedUpForEveryone()).toBe(false);
    await query("UPDATE rate_limits SET count = $1 WHERE key = 'demo:everyone'", [DEMO_TOTAL_DAILY_LIMIT]);
    expect(await demoUsedUpForEveryone()).toBe(true);
    // Asking takes nothing.
    const [row] = await query<{ count: number }>("SELECT count FROM rate_limits WHERE key = 'demo:everyone'");
    expect(row.count).toBe(DEMO_TOTAL_DAILY_LIMIT);
    expect(await takeDemoAnswer(bob.id)).toMatchObject({ allowed: false, scope: "everyone" });
  });

  it("stops all guests once their shared share is used, leaving the students' answers", async () => {
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`demo:${bob.id}`, "demo:everyone", "demo:guests"]]);
    const guest = { guestDailyLimit: 15 };
    expect((await takeDemoAnswer(alice.id + "-guest", guest)).allowed).toBe(true);
    await query("UPDATE rate_limits SET count = $1 WHERE key = 'demo:guests'", [GUEST_TOTAL_DAILY_LIMIT]);
    // Another guest, with all of their own answers left.
    expect(await takeDemoAnswer(bob.id, guest)).toMatchObject({ allowed: false, scope: "guests" });
    // The refused guest used none of everyone's total, and a student is still answered.
    expect((await takeDemoAnswer(bob.id)).allowed).toBe(true);
    const [total] = await query<{ count: number }>("SELECT count FROM rate_limits WHERE key = 'demo:everyone'");
    expect(total.count).toBe(2);
    await query("DELETE FROM rate_limits WHERE key = $1", [`demo:${alice.id}-guest`]);
  });

  it("gives an answer back when nothing came of it, to the student, the guests and everyone", async () => {
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [[`demo:${bob.id}`, "demo:everyone", "demo:guests"]]);
    const taken = await takeDemoAnswer(bob.id, { guestDailyLimit: 15 });
    expect(taken.allowed).toBe(true);
    expect(await demoAnswersLeft(bob.id, 15)).toBe(14);
    await giveBackDemoAnswer(taken.allowed ? taken.taken : null);
    expect(await demoAnswersLeft(bob.id, 15)).toBe(15);
    const counts = await query<{ key: string; count: number }>("SELECT key, count FROM rate_limits WHERE key = ANY($1) ORDER BY key", [["demo:everyone", "demo:guests"]]);
    expect(counts.map((r) => r.count)).toEqual([0, 0]);
    // Never below nothing.
    await giveBackDemoAnswer(taken.allowed ? taken.taken : null);
    expect(await demoAnswersLeft(bob.id, 15)).toBe(15);
    // Only the student's own count: Alice's stays as it is.
    const before = await demoAnswersLeft(alice.id);
    await giveBackDemoAnswer(taken.allowed ? taken.taken : null);
    expect(await demoAnswersLeft(alice.id)).toBe(before);
  });
});
