/**
 * RAG-004: Process cleaned HTML chapters into structured chunks using Claude Sonnet 4.5.
 */
import fs from "fs";
import path from "path";
import { generateObject } from "ai";
import { gateway } from "ai";
import {
  CURRICULUM_PROCESSED_DIR,
  CHUNKING_MODEL,
  RATE_LIMIT_DELAY_MS,
} from "./config.js";
import { chapterChunksSchema, type CurriculumChunk } from "./schemas.js";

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

async function processChapter(
  filePath: string,
  retries = 3
): Promise<CurriculumChunk[]> {
  const html = fs.readFileSync(filePath, "utf-8");

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const { object } = await generateObject({
        model: gateway(CHUNKING_MODEL),
        schema: chapterChunksSchema,
        system: SYSTEM_PROMPT,
        prompt: html,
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
