/**
 * RAG-008: Validate loaded data and test RAG search.
 */
import {
  supabaseAdmin,
  AI_GATEWAY_API_KEY,
  AI_GATEWAY_BASE_URL,
  EMBEDDING_MODEL,
} from "./config.js";

interface ValidationResult {
  passed: boolean;
  message: string;
}

async function check(
  name: string,
  fn: () => Promise<ValidationResult>
): Promise<boolean> {
  try {
    const result = await fn();
    const icon = result.passed ? "✓" : "✗";
    console.log(`  ${icon} ${name}: ${result.message}`);
    return result.passed;
  } catch (err) {
    console.log(`  ✗ ${name}: ERROR - ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

async function generateQueryEmbedding(text: string): Promise<number[]> {
  const res = await fetch(`${AI_GATEWAY_BASE_URL}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${AI_GATEWAY_API_KEY}`,
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: [text],
    }),
  });

  if (!res.ok) {
    throw new Error(`Embedding API error: ${res.status}`);
  }

  const json = await res.json();
  return json.data[0].embedding;
}

export async function validate(): Promise<void> {
  console.log("\n--- Validation ---");

  let allPassed = true;

  // 1. Total chunk count
  allPassed =
    (await check("Total chunk count > 200", async () => {
      const { count } = await supabaseAdmin
        .from("content_chunks")
        .select("*", { count: "exact", head: true })
        .eq("subject", "R1");
      return {
        passed: (count ?? 0) > 200,
        message: `${count} chunks found`,
      };
    })) && allPassed;

  // 2. Required content types represented (solution is optional — only if exams include answer keys)
  allPassed =
    (await check("Required content_types present", async () => {
      const { data } = await supabaseAdmin
        .from("content_chunks")
        .select("content_type")
        .eq("subject", "R1");
      const types = new Set(data?.map((r) => r.content_type));
      const required = ["theory", "rule", "example", "exercise", "exam_question"];
      const optional = ["solution"];
      const missing = required.filter((t) => !types.has(t));
      const missingOptional = optional.filter((t) => !types.has(t));
      const note = missingOptional.length > 0 ? ` (optional missing: ${missingOptional.join(", ")})` : "";
      return {
        passed: missing.length === 0,
        message:
          missing.length === 0
            ? `All required types present: ${[...types].join(", ")}${note}`
            : `Missing required: ${missing.join(", ")}`,
      };
    })) && allPassed;

  // 3. All chapters represented
  allPassed =
    (await check("All 8 chapters + Eksamen present", async () => {
      const { data } = await supabaseAdmin
        .from("content_chunks")
        .select("chapter")
        .eq("subject", "R1");
      const chapters = new Set(data?.map((r) => r.chapter));
      const expected = ["Kap1", "Kap2", "Kap3", "Kap4", "Kap5", "Kap6", "Kap7", "Kap8", "Eksamen"];
      const missing = expected.filter((c) => !chapters.has(c));
      return {
        passed: missing.length === 0,
        message:
          missing.length === 0
            ? `All chapters present: ${[...chapters].sort().join(", ")}`
            : `Missing: ${missing.join(", ")}`,
      };
    })) && allPassed;

  // 4. Exam chunks have valid metadata
  allPassed =
    (await check("Exam chunks have valid metadata", async () => {
      const { data } = await supabaseAdmin
        .from("content_chunks")
        .select("exam_metadata")
        .eq("chapter", "Eksamen");
      const invalid = data?.filter(
        (r) =>
          !r.exam_metadata ||
          !r.exam_metadata.year ||
          !r.exam_metadata.semester
      );
      return {
        passed: (invalid?.length ?? 0) === 0,
        message: `${data?.length} exam chunks, ${invalid?.length ?? 0} missing metadata`,
      };
    })) && allPassed;

  // 5. No empty content
  allPassed =
    (await check("No chunks with empty content", async () => {
      const { data } = await supabaseAdmin
        .from("content_chunks")
        .select("id, content")
        .eq("subject", "R1");
      const empty = data?.filter((r) => !r.content || r.content.trim().length === 0);
      return {
        passed: (empty?.length ?? 0) === 0,
        message: `${empty?.length ?? 0} empty chunks found`,
      };
    })) && allPassed;

  // 6. Competency goals populated (at least 80%)
  allPassed =
    (await check("Competency goals populated (≥80%)", async () => {
      const { data } = await supabaseAdmin
        .from("content_chunks")
        .select("competency_goals")
        .eq("subject", "R1");
      const withGoals = data?.filter(
        (r) => r.competency_goals && r.competency_goals.length > 0
      );
      const pct =
        data && data.length > 0
          ? ((withGoals?.length ?? 0) / data.length) * 100
          : 0;
      return {
        passed: pct >= 80,
        message: `${withGoals?.length}/${data?.length} (${pct.toFixed(1)}%) have competency goals`,
      };
    })) && allPassed;

  // 7. Sample hybrid search
  allPassed =
    (await check("Hybrid search returns results", async () => {
      const queryText = "Hva er den deriverte av e^x?";
      const embedding = await generateQueryEmbedding(queryText);

      const { data, error } = await supabaseAdmin.rpc("match_content_chunks", {
        query_embedding: embedding,
        query_text: queryText,
        match_count: 5,
      });

      if (error) throw new Error(error.message);
      return {
        passed: (data?.length ?? 0) > 0,
        message: `${data?.length} results for "${queryText}" — top: "${data?.[0]?.topic}"`,
      };
    })) && allPassed;

  // Summary
  console.log(
    `\n  ${allPassed ? "✓ All checks passed!" : "✗ Some checks failed. Review output above."}`
  );

  if (!allPassed) {
    process.exit(1);
  }
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  validate().catch((err) => {
    console.error("Validation failed:", err);
    process.exit(1);
  });
}
