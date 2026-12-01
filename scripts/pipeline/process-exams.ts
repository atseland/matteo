/**
 * Process exam PDFs into structured chunks with an LLM (via pi).
 *
 * pi sends text and images, so each PDF page is rendered to PNG first and the
 * model reads the pages visually (which also captures figures and graphs).
 */
import fs from "node:fs";
import path from "node:path";
import type { ImageContent } from "@earendil-works/pi-ai";
import { pdf } from "pdf-to-img";
import {
  EXAMS_PROCESSED_DIR,
  EXAMS_RAW_DIR,
  PDF_RENDER_SCALE,
  RATE_LIMIT_DELAY_MS,
} from "./config";
import { KOMPETANSEMAL } from "./competency-goals";
import { generateStructured } from "./llm";
import { examChunksSchema, type ExamChunk } from "./schemas";

const SYSTEM_PROMPT = `Du er en ekspert på norsk R1-matematikk. Analyser denne eksamenen (sidene er vedlagt som bilder) og konverter
den til strukturerte chunks.

For hver oppgave, lag to chunks:
1. \`exam_question\`: Selve oppgaveteksten
2. \`solution\`: Løsningsforslaget (hvis det finnes i dokumentet)

For hver chunk:
- \`topic\`: "Del X Oppgave Y" (f.eks. "Del 1 Oppgave 3")
- \`content\`: Full oppgavetekst/løsning i Markdown + LaTeX
- \`exam_metadata\`: Fyll inn year, semester, part, calculator basert på dokumentet
  - Del 1: uten hjelpemidler (calculator: false)
  - Del 2: med hjelpemidler (calculator: true)
- \`competency_goals\`: Relevante kompetansemål-koder

${KOMPETANSEMAL}

VIKTIG:
- Behold all matematisk notasjon nøyaktig i LaTeX-format ($...$ for inline, $$...$$ for display)
- Figurer/grafer: Beskriv dem i tekst (f.eks. "[Figur: Graf av f(x) med toppunkt i (2,5)]")
- Hold oppgave og løsning som separate chunks, men med samme topic
- Hvis dokumentet ikke inneholder løsninger, lag kun exam_question chunks`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Parse filename to extract exam metadata: R1_V24.pdf → { year: 2024, semester: "V" } */
function parseExamFilename(filename: string): { year: number; semester: "V" | "H" } {
  const match = filename.match(/R1_(V|H)(\d{2})\.pdf/);
  if (!match) throw new Error(`Cannot parse exam filename: ${filename}`);
  return {
    semester: match[1] as "V" | "H",
    year: 2000 + parseInt(match[2], 10),
  };
}

async function renderPages(filePath: string): Promise<ImageContent[]> {
  const pages: ImageContent[] = [];
  const document = await pdf(filePath, { scale: PDF_RENDER_SCALE });
  for await (const page of document) {
    pages.push({ type: "image", data: page.toString("base64"), mimeType: "image/png" });
  }
  return pages;
}

async function processExam(
  filePath: string,
  metadata: { year: number; semester: "V" | "H" }
): Promise<ExamChunk[]> {
  const pages = await renderPages(filePath);
  const { chunks } = await generateStructured({
    schema: examChunksSchema,
    system: SYSTEM_PROMPT,
    content: [
      {
        type: "text",
        text: `Dette er R1-eksamen fra ${metadata.semester === "V" ? "vår" : "høst"} ${metadata.year} (${pages.length} sider, vedlagt som bilder). Analyser sidene og produser strukturerte chunks.`,
      },
      ...pages,
    ],
  });
  return chunks;
}

export async function processExams(): Promise<void> {
  // Ensure output directory exists
  fs.mkdirSync(EXAMS_PROCESSED_DIR, { recursive: true });

  const files = fs
    .readdirSync(EXAMS_RAW_DIR)
    .filter((f) => f.startsWith("R1_") && f.endsWith(".pdf"))
    .sort();

  console.log(`\n--- Process Exams (${files.length} PDFs) ---`);

  let totalChunks = 0;

  for (const file of files) {
    const filePath = path.join(EXAMS_RAW_DIR, file);
    const metadata = parseExamFilename(file);

    console.log(`  Processing ${file} (${metadata.semester}${metadata.year})...`);

    const chunks = await processExam(filePath, metadata);

    // Save JSON output
    const outputName = file.replace(".pdf", "_chunks.json");
    const outputPath = path.join(EXAMS_PROCESSED_DIR, outputName);
    fs.writeFileSync(outputPath, JSON.stringify(chunks, null, 2), "utf-8");

    totalChunks += chunks.length;
    console.log(`    → ${chunks.length} chunks saved to ${outputName}`);

    // Rate limit between exams
    await sleep(RATE_LIMIT_DELAY_MS);
  }

  console.log(`  ✓ ${totalChunks} total exam chunks`);
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  processExams().catch((err) => {
    console.error("Process exams failed:", err);
    process.exit(1);
  });
}
