/**
 * Process cleaned HTML chapters into structured chunks with an LLM (via pi).
 */
import fs from "node:fs";
import path from "node:path";
import { CURRICULUM_PROCESSED_DIR, RATE_LIMIT_DELAY_MS } from "./config";
import { KOMPETANSEMAL } from "./competency-goals";
import { generateStructured } from "./llm";
import { chapterChunksSchema, type CurriculumChunk } from "./schemas";

const SYSTEM_PROMPT = `Du er en ekspert på norsk R1-matematikk. Analyser dette HTML-kapitlet fra en R1-lærebok
og del innholdet opp i semantiske chunks.

For hver chunk:
- Bestem \`topic\`: kort beskrivende tittel for temaet
- Bestem \`content_type\`: "theory" (forklaring/teori), "rule" (formel/definisjon/teorem),
  "example" (utregnet eksempel), eller "exercise" (oppgave)
- Behold all LaTeX-notasjon ($...$ og $$...$$) nøyaktig som den er
- Konverter HTML-formatering til Markdown (overskrifter, lister, tabeller)
- Tagg med relevante kompetansemål fra tabellen under

${KOMPETANSEMAL}

VIKTIG:
- Hver chunk skal være selvstendig og forståelig alene
- Inkluder nok kontekst i hver chunk til at en student kan forstå innholdet
- Ikke lag chunks som er for korte (<50 ord) eller for lange (>800 ord)
- Behold alle matematiske uttrykk nøyaktig — ikke forenkle eller endre dem
- Dropp bilder/figurer, men behold eventuell bildetekst som kontekst
- Bruk standard LaTeX-notasjon med $...$ for inline og $$...$$ for display math`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function processChapter(filePath: string): Promise<CurriculumChunk[]> {
  const html = fs.readFileSync(filePath, "utf-8");
  const { chunks } = await generateStructured({
    schema: chapterChunksSchema,
    system: SYSTEM_PROMPT,
    content: [{ type: "text", text: html }],
  });
  return chunks;
}

export async function processCurriculum(): Promise<void> {
  const files = fs
    .readdirSync(CURRICULUM_PROCESSED_DIR)
    .filter((f) => f.endsWith("_clean.html"))
    .sort();

  console.log(`\n--- Process Curriculum (${files.length} chapters) ---`);

  let totalChunks = 0;

  for (const file of files) {
    const filePath = path.join(CURRICULUM_PROCESSED_DIR, file);
    const chapterMatch = file.match(/Kap(\d+)/);
    const chapterNum = chapterMatch ? chapterMatch[1] : "?";

    console.log(`  Processing ${file} (Kap${chapterNum})...`);

    const chunks = await processChapter(filePath);

    // Save JSON output
    const outputName = file.replace("_clean.html", "_chunks.json");
    const outputPath = path.join(CURRICULUM_PROCESSED_DIR, outputName);
    fs.writeFileSync(outputPath, JSON.stringify(chunks, null, 2), "utf-8");

    totalChunks += chunks.length;
    console.log(`    → ${chunks.length} chunks saved to ${outputName}`);

    // Rate limit between chapters
    await sleep(RATE_LIMIT_DELAY_MS);
  }

  console.log(`  ✓ ${totalChunks} total curriculum chunks`);
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  processCurriculum().catch((err) => {
    console.error("Process curriculum failed:", err);
    process.exit(1);
  });
}
