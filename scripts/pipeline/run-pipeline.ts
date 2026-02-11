/**
 * RAG-007: Orchestrate the full content pipeline.
 *
 * Steps:
 *   1. Strip HTML (clean base64 from curriculum chapters)
 *   2. Process curriculum (HTML → structured chunks via LLM)
 *   3. Process exams (PDF → structured chunks via LLM)
 *   4. Embed and load (generate embeddings + insert into Supabase)
 */
import { stripHtml } from "./strip-html.js";
import { processCurriculum } from "./process-curriculum.js";
import { processExams } from "./process-exams.js";
import { embedAndLoad } from "./embed-and-load.js";

async function main() {
  console.log("=== Math-RAG Content Pipeline ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  const startTime = Date.now();

  // Step 1: Strip HTML
  await stripHtml();

  // Step 2 & 3: Process curriculum and exams (sequential to respect rate limits)
  await processCurriculum();
  await processExams();

  // Step 4: Embed and load
  await embedAndLoad();

  const elapsed = ((Date.now() - startTime) / 1000 / 60).toFixed(1);
  console.log(`\n=== Pipeline complete in ${elapsed} minutes ===`);
}

main().catch((err) => {
  console.error("\n=== Pipeline FAILED ===");
  console.error(err);
  process.exit(1);
});
