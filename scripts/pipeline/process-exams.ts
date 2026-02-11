/**
 * RAG-005: Process exam PDFs into structured chunks using Claude Sonnet 4.5.
 */
import fs from "fs";
import path from "path";
import { generateObject } from "ai";
import { gateway } from "ai";
import {
  EXAMS_RAW_DIR,
  EXAMS_PROCESSED_DIR,
  CHUNKING_MODEL,
  RATE_LIMIT_DELAY_MS,
} from "./config.js";
import { examChunksSchema, type ExamChunk } from "./schemas.js";

const KOMPETANSEMAL = `
| Kode  | Kompetansemål |
|-------|---------------|
| R1-01 | planlegge og gjennomføre et selvstendig arbeid med reelle datasett knyttet til naturvitenskapelige temaer og forhold, og analysere og presentere funn |
| R1-02 | forstå begrepene vekstfart, grenseverdi, derivasjon og kontinuitet, og bruke disse for å løse praktiske problemer |
| R1-03 | bruke ulike strategier for å utforske og bestemme grenseverdier til funksjoner, og utforske og argumentere for anvendelser av grenseverdier |
| R1-04 | bestemme den deriverte i et punkt geometrisk, algebraisk og ved numeriske metoder, og gi eksempler på funksjoner som ikke er deriverbare i gitte punkter |
| R1-05 | analysere og tolke ulike funksjoner ved å bruke derivasjon |
| R1-06 | anvende derivasjon til å analysere og tolke egne matematiske modeller av reelle datasett |
| R1-07 | utforske og forstå regneregler for potenser og logaritmer, og bruke ulike strategier for å løse eksponentialligninger og logaritmeligninger |
| R1-08 | modellere og analysere eksponentiell og logistisk vekst i reelle datasett |
| R1-09 | gjøre rede for og argumentere for om en funksjon er kontinuerlig eller diskontinuerlig i et punkt i et definisjonsområde, og gi eksempler på anvendelser av diskontinuerlige funksjoner |
| R1-10 | utforske, analysere og derivere ulike funksjoner og deres omvendte funksjoner, og gjøre rede for egenskaper til og sammenhenger mellom slike funksjoner |
| R1-11 | anvende parameterframstillinger til linjer og bruke parameterframstillinger til å løse naturvitenskapelige problemer |
| R1-12 | forstå begrepet vektor og regneregler for vektorer i planet, og bruke vektorer til å beregne ulike størrelser i planet |
`.trim();

const SYSTEM_PROMPT = `Du er en ekspert på norsk R1-matematikk. Analyser denne eksamens-PDF-en og konverter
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

async function processExam(
  filePath: string,
  metadata: { year: number; semester: "V" | "H" },
  retries = 3
): Promise<ExamChunk[]> {
  const pdfBuffer = fs.readFileSync(filePath);

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const { object } = await generateObject({
        model: gateway(CHUNKING_MODEL),
        schema: examChunksSchema,
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Dette er R1-eksamen fra ${metadata.semester === "V" ? "vår" : "høst"} ${metadata.year}. Analyser PDF-en og produser strukturerte chunks.`,
              },
              {
                type: "file",
                mediaType: "application/pdf",
                data: pdfBuffer,
              },
            ],
          },
        ],
      });
      return object.chunks;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < retries && (msg.includes("429") || msg.includes("rate"))) {
        const delay = RATE_LIMIT_DELAY_MS * Math.pow(2, attempt - 1);
        console.warn(`    Rate limited, retrying in ${delay}ms...`);
        await sleep(delay);
        continue;
      }
      throw err;
    }
  }
  throw new Error("Unreachable");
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
