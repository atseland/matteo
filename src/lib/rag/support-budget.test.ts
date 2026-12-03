import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";

// Stand-ins for Opper's calls that ask the budget before each attempt, as the real ones do.
const attempts = { embed: 0, rerank: 0 };
const embed = vi.fn(async (_model: string, _texts: string[], _timeout?: number, beforeAttempt?: () => Promise<boolean>) => {
  if (beforeAttempt && !(await beforeAttempt())) throw new Error("budget_exhausted");
  attempts.embed++;
  throw new Error("no vectors in this test");
});
const rerank = vi.fn(async (_m: string, _q: string, _d: string[], _n?: number, _t?: number, beforeAttempt?: () => Promise<boolean>) => {
  if (beforeAttempt && !(await beforeAttempt())) throw new Error("budget_exhausted");
  attempts.rerank++;
  return [] as { index: number; score: number }[];
});
vi.mock("@/lib/opper", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/opper")>()),
  embed: (...args: Parameters<typeof embed>) => embed(...args),
  rerank: (...args: Parameters<typeof rerank>) => rerank(...args),
}));

const { retrieve } = await import("./retrieve");
const { supportDailyLimit, takeSupportCall } = await import("./support-budget");

const SUBJECT = "test-budget";
const KEY = "opper-support:everyone";

describe("support budget limit", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults, and rejects a value that is not a whole number", () => {
    expect(supportDailyLimit()).toBe(3000);
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "lots");
    expect(() => supportDailyLimit()).toThrow("OPPER_SUPPORT_DAILY_LIMIT");
  });
});

describe.skipIf(!hasDatabase)("support budget (Postgres)", () => {
  async function insertUnit(id: string, title: string, text: string) {
    await query(
      `INSERT INTO content_units (id, subject, doc_id, doc_title, doc_type, kind, headings, role, focus, context,
                                  searchable, search_text, videos)
       VALUES ($1, $2, $1, $3, 'Fagstoff', 'section', '{}', 'explains', $4, $4, true, $3 || ' ' || $4, '[]'::jsonb)`,
      [id, SUBJECT, title, text]
    );
  }

  beforeAll(async () => {
    await query("DELETE FROM content_units WHERE subject = $1", [SUBJECT]);
    await insertUnit("test-budget-u", "Vektorer", "En vektor har lengde og retning.");
    await insertUnit("test-budget-u2", "Vektorer to", "Vektor lengde i planet.");
  });

  beforeEach(async () => {
    embed.mockClear();
    rerank.mockClear();
    attempts.embed = 0;
    attempts.rerank = 0;
    vi.stubEnv("OPPER_API_KEY", "op-test");
    await query("DELETE FROM rate_limits WHERE key = $1", [KEY]);
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await query("DELETE FROM content_units WHERE subject = $1", [SUBJECT]);
    await query("DELETE FROM rate_limits WHERE key = $1", [KEY]);
  });

  it("takes calls until the day's budget is used, for everyone together", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "2");
    expect(await takeSupportCall()).toBe(true);
    expect(await takeSupportCall()).toBe(true);
    expect(await takeSupportCall()).toBe(false);
  });

  it("makes no paid calls when the limit is 0", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "0");
    expect(await takeSupportCall()).toBe(false);
  });

  it("falls back to text search when the budget is used up, and the student still gets an answer", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "2");
    for (let i = 0; i < 4; i++) {
      const { units } = await retrieve("hva er en vektor med lengde og retning", { subject: SUBJECT });
      expect(units.map((u) => u.id)).toContain("test-budget-u");
    }
    expect(attempts.embed).toBe(2);
  });

  it("counts reranking against the same budget, and skips it when the budget is gone", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "1");
    // The one call goes to the embedding, so the reranker isn't allowed to make its request.
    await retrieve("vektor lengde", { subject: SUBJECT, rerank: true });
    expect(rerank).toHaveBeenCalled();
    expect(attempts).toEqual({ embed: 1, rerank: 0 });
  });

  it("does not count calls when the caller turns the budget off", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "0");
    await retrieve("vektor", { subject: SUBJECT, budget: false });
    expect(attempts.embed).toBe(1);
  });
});
