import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";

const embed = vi.fn();
const rerank = vi.fn();
vi.mock("@/lib/opper", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/opper")>()),
  embed: (...args: unknown[]) => embed(...args),
  rerank: (...args: unknown[]) => rerank(...args),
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
    embed.mockReset();
    rerank.mockReset();
    embed.mockRejectedValue(new Error("no vectors in this test"));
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
    expect(embed).toHaveBeenCalledTimes(2);
  });

  it("counts reranking against the same budget, and skips it when the budget is gone", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "1");
    rerank.mockResolvedValue([]);
    // The one call goes to the embedding, so the reranker is not reached.
    await retrieve("vektor lengde", { subject: SUBJECT, rerank: true });
    expect(embed).toHaveBeenCalledTimes(1);
    expect(rerank).not.toHaveBeenCalled();
  });

  it("does not count calls when the caller turns the budget off", async () => {
    vi.stubEnv("OPPER_SUPPORT_DAILY_LIMIT", "0");
    await retrieve("vektor", { subject: SUBJECT, budget: false });
    expect(embed).toHaveBeenCalledTimes(1);
  });
});
