import { describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { hybridSearch } from "./search";

// End-to-end retrieval against the demo content (npm run db:seed-demo):
// local embeddings + Norwegian full-text search + RRF in SQL.
const hasContent =
  hasDatabase &&
  (await query<{ n: number }>("SELECT count(*)::int AS n FROM content_chunks").catch(() => [{ n: 0 }]))[0]
    .n > 0;

describe.skipIf(!hasContent)("hybridSearch (Postgres + local embeddings)", () => {
  it("finds the chain rule for a question phrased differently", async () => {
    const results = await hybridSearch("hvordan deriverer jeg en sammensatt funksjon?", 3);
    expect(results.map((r) => r.topic)).toContain("Produktregelen og kjerneregelen");
  }, 120_000);

  it("finds exponential equations", async () => {
    const results = await hybridSearch("løs likningen e^(2x) = 5", 3);
    expect(results.map((r) => r.topic)).toContain("Eksponentiallikninger");
  }, 120_000);

  it("ranks by fused score", async () => {
    const results = await hybridSearch("skalarprodukt vektorer", 5);
    const scores = results.map((r) => r.rrf_score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(results[0].topic).toBe("Skalarprodukt i planet");
  }, 120_000);
});
