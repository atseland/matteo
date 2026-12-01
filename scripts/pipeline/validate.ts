/**
 * Validate loaded content and run a sample hybrid search.
 */
import "../env";
import { getPool, query } from "../../src/lib/db";
import { hybridSearch } from "../../src/lib/rag/search";

type Check = { passed: boolean; message: string };

async function check(name: string, fn: () => Promise<Check>): Promise<boolean> {
  try {
    const result = await fn();
    console.log(`  ${result.passed ? "✓" : "✗"} ${name}: ${result.message}`);
    return result.passed;
  } catch (err) {
    console.log(`  ✗ ${name}: ERROR - ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

const REQUIRED_TYPES = ["theory", "rule", "example", "exercise", "exam_question"];
const EXPECTED_CHAPTERS = ["Kap1", "Kap2", "Kap3", "Kap4", "Kap5", "Kap6", "Kap7", "Kap8", "Eksamen"];

export async function validate(): Promise<boolean> {
  console.log("\n--- Validation ---");
  const results: boolean[] = [];

  results.push(
    await check("Total chunk count > 200", async () => {
      const [{ count }] = await query<{ count: number }>(
        "SELECT count(*)::int AS count FROM content_chunks WHERE subject = 'R1'"
      );
      return { passed: count > 200, message: `${count} chunks found` };
    })
  );

  results.push(
    await check("Required content types present", async () => {
      const rows = await query<{ content_type: string }>(
        "SELECT DISTINCT content_type FROM content_chunks WHERE subject = 'R1'"
      );
      const types = new Set(rows.map((r) => r.content_type));
      const missing = REQUIRED_TYPES.filter((t) => !types.has(t));
      return {
        passed: missing.length === 0,
        message: missing.length === 0 ? [...types].join(", ") : `Missing: ${missing.join(", ")}`,
      };
    })
  );

  results.push(
    await check("All 8 chapters + Eksamen present", async () => {
      const rows = await query<{ chapter: string }>(
        "SELECT DISTINCT chapter FROM content_chunks WHERE subject = 'R1'"
      );
      const chapters = new Set(rows.map((r) => r.chapter));
      const missing = EXPECTED_CHAPTERS.filter((c) => !chapters.has(c));
      return {
        passed: missing.length === 0,
        message: missing.length === 0 ? "all present" : `Missing: ${missing.join(", ")}`,
      };
    })
  );

  results.push(
    await check("Exam chunks have year and semester", async () => {
      const [{ total, invalid }] = await query<{ total: number; invalid: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE exam_metadata->>'year' IS NULL OR exam_metadata->>'semester' IS NULL)::int AS invalid
         FROM content_chunks WHERE chapter = 'Eksamen'`
      );
      return { passed: invalid === 0, message: `${total} exam chunks, ${invalid} missing metadata` };
    })
  );

  results.push(
    await check("No chunks with empty content", async () => {
      const [{ count }] = await query<{ count: number }>(
        "SELECT count(*)::int AS count FROM content_chunks WHERE btrim(content) = ''"
      );
      return { passed: count === 0, message: `${count} empty chunks` };
    })
  );

  results.push(
    await check("Competency goals populated (≥80%)", async () => {
      const [{ total, tagged }] = await query<{ total: number; tagged: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE cardinality(competency_goals) > 0)::int AS tagged
         FROM content_chunks WHERE subject = 'R1'`
      );
      const pct = total > 0 ? (tagged / total) * 100 : 0;
      return { passed: pct >= 80, message: `${tagged}/${total} (${pct.toFixed(1)}%)` };
    })
  );

  results.push(
    await check("Hybrid search returns results", async () => {
      const text = "Hva er den deriverte av e^x?";
      const hits = await hybridSearch(text, 5);
      return {
        passed: hits.length > 0,
        message: `${hits.length} results for "${text}", top: "${hits[0]?.topic}"`,
      };
    })
  );

  const allPassed = results.every(Boolean);
  console.log(`\n  ${allPassed ? "✓ All checks passed!" : "✗ Some checks failed. Review output above."}`);
  return allPassed;
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  validate()
    .then(async (ok) => {
      await getPool().end();
      if (!ok) process.exit(1);
    })
    .catch((err) => {
      console.error("Validation failed:", err);
      process.exit(1);
    });
}
