# Content Pipeline — Implementation Tasks

> **Goal:** Convert raw R1 curriculum (8 HTML chapters) and exams (8 PDFs) into structured, embedded chunks in the `content_chunks` table in Supabase.

---

## Architecture Overview

```
data/raw/R1/curriculum/*.html ─┐
                                ├─→ [strip-html] → clean HTML (no base64)
                                │   [process-curriculum] → chunks JSON (per chapter)
                                │
data/raw/R1/exams/*.pdf ───────┤   [process-exams] → chunks JSON (per exam)
                                │
                                ├─→ [embed-and-load] → embeddings + Supabase insert
                                │                      + seed.sql backup
                                │
LK20 kompetansemål ────────────┘   (baked into prompts for tagging)
```

### Tech Stack

| Component | Technology | Notes |
|-----------|-----------|-------|
| Script runtime | `tsx` (TypeScript) | Reuses project tsconfig and path aliases |
| Conversion model | Claude Sonnet 4.5 via AI Gateway | Structured output via `generateObject` |
| Embedding model | text-embedding-3-small via AI Gateway | 1536 dims, HTTP REST batch API |
| Database client | `@supabase/supabase-js` with service role key | Bypasses RLS for admin inserts |
| Schema validation | Zod | Validates LLM output structure |

### Output Schema (per chunk)

```typescript
{
  subject: "R1",
  chapter: string,        // "Kap1", "Kap2", ..., "Kap8"
  topic: string,          // "Polynomfunksjoner", "Kjerneregelen", etc.
  content_type: "theory" | "rule" | "example" | "exercise" | "exam_question" | "solution",
  content: string,        // Markdown + LaTeX
  competency_goals: string[],  // LK20 goal codes, e.g. ["R1-2", "R1-5"]
  exam_metadata?: {       // Only for exam content
    year: number,
    semester: "V" | "H",
    part: 1 | 2,
    calculator: boolean
  }
}
```

### LK20 Kompetansemål (R1)

These are included in the chunking prompts so the LLM can tag each chunk:

| Kode | Kompetansemål |
|------|---------------|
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

---

## Tasks

### RAG-001: Pipeline Infrastructure

**Description:** Create shared utilities for all pipeline scripts.

**Files to create:**
- `scripts/pipeline/config.ts`

**Details:**
- Load environment variables from `.env.local` using `dotenv`
- Create Supabase client with `SUPABASE_SERVICE_ROLE_KEY` (bypasses RLS)
- Export AI Gateway base URL and API key constants
- Export data directory paths (`data/raw/R1/`, `data/processed/R1/`)
- Add `dotenv` as a dev dependency if not already present

**Acceptance criteria:**
- `config.ts` exports a working Supabase admin client
- Environment variables are validated on import (throws if missing)

---

### RAG-002: Zod Schemas for Structured Output

**Description:** Define Zod schemas that match the `content_chunks` table and are used with `generateObject`.

**Files to create:**
- `scripts/pipeline/schemas.ts`

**Details:**

```typescript
// Curriculum chunk schema (theory, rule, example, exercise from textbook)
const curriculumChunkSchema = z.object({
  topic: z.string(),
  content_type: z.enum(["theory", "rule", "example", "exercise"]),
  content: z.string(),
  competency_goals: z.array(z.string()),
});

// Array of chunks from a single chapter
const chapterChunksSchema = z.object({
  chunks: z.array(curriculumChunkSchema),
});

// Exam chunk schema (exam_question, solution from exams)
const examChunkSchema = z.object({
  topic: z.string(),         // e.g. "Del 1 Oppgave 3"
  content_type: z.enum(["exam_question", "solution"]),
  content: z.string(),
  competency_goals: z.array(z.string()),
  exam_metadata: z.object({
    year: z.number(),
    semester: z.enum(["V", "H"]),
    part: z.number(),
    calculator: z.boolean(),
  }),
});

// Array of chunks from a single exam
const examChunksSchema = z.object({
  chunks: z.array(examChunkSchema),
});
```

**Acceptance criteria:**
- Schemas compile without errors
- Schemas match the `content_chunks` table constraints

---

### RAG-003: HTML Preprocessing — Strip Base64

**Description:** Strip base64-encoded images and fonts from HTML chapter files to reduce size before sending to LLM. Output clean HTML to `data/processed/R1/curriculum/`.

**Files to create:**
- `scripts/pipeline/strip-html.ts`

**Details:**
- Read each `data/raw/R1/curriculum/R1_Kap*.html`
- Use regex or a lightweight HTML parser to:
  - Remove all `<img>` tags with `src="data:image/..."` (base64 images)
  - Remove inline `<style>` blocks and `<link>` tags (CSS)
  - Remove `<script>` tags
  - Keep all text content, headings, math notation, tables, lists
- Write cleaned HTML to `data/processed/R1/curriculum/R1_Kap*_clean.html`
- Log size reduction per file (expect ~90% reduction)

**Why strip instead of sending raw?**
- Raw files are 6-8MB each (mostly base64 images)
- Claude's context window can handle the text, but not the bloated base64
- We're deliberately dropping images (per user decision) and generating visuals on-demand later

**Acceptance criteria:**
- 8 cleaned HTML files in `data/processed/R1/curriculum/`
- Each file is <500KB (text content only)
- No base64 data URIs remain in output
- All text/math content is preserved

---

### RAG-004: Process Curriculum — HTML to Structured Chunks

**Description:** Send cleaned HTML chapters to Claude Sonnet 4.5 with `generateObject` to produce structured, tagged chunks per chapter.

**Files to create:**
- `scripts/pipeline/process-curriculum.ts`

**Dependencies:** RAG-001, RAG-002, RAG-003

**Details:**
- For each cleaned HTML chapter file:
  1. Read the clean HTML content
  2. Call `generateObject` with Claude Sonnet 4.5:
     - System prompt with chunking instructions + LK20 kompetansemål reference table
     - User message with the HTML content
     - Schema: `chapterChunksSchema`
  3. Save output as `data/processed/R1/curriculum/R1_Kap*_chunks.json`

**LLM prompt strategy:**

```
Du er en ekspert på norsk R1-matematikk. Analyser dette HTML-kapitlet fra en R1-lærebok
og del innholdet opp i semantiske chunks.

For hver chunk:
- Bestem `topic`: kort beskrivende tittel for temaet
- Bestem `content_type`: "theory" (forklaring/teori), "rule" (formel/definisjon/teorem),
  "example" (utregnet eksempel), eller "exercise" (oppgave)
- Behold all LaTeX-notasjon ($...$ og $$...$$) nøyaktig som den er
- Konverter HTML-formatering til Markdown (overskrifter, lister, tabeller)
- Tagg med relevante kompetansemål fra tabellen under

[Kompetansemål-tabell]

VIKTIG:
- Hver chunk skal være selvstendig og forståelig alene
- Inkluder nok kontekst i hver chunk til at en student kan forstå innholdet
- Ikke lag chunks som er for korte (<50 ord) eller for lange (>800 ord)
- Behold alle matematiske uttrykk nøyaktig — ikke forenkle eller endre dem
- Dropp bilder/figurer, men behold eventuell bildetekst som kontekst
```

**Rate limiting:**
- Process one chapter at a time (sequential)
- 2-second delay between API calls
- Retry with exponential backoff on rate limit errors

**Acceptance criteria:**
- 8 JSON files, one per chapter
- Each file contains an array of chunks with valid structure
- Total chunk count is reasonable (estimate: 200-400 chunks across all chapters)
- No chunks with empty content or missing topic

---

### RAG-005: Process Exams — PDF to Structured Chunks

**Description:** Send exam PDFs directly to Claude Sonnet 4.5 with `generateObject` to produce structured exam chunks.

**Files to create:**
- `scripts/pipeline/process-exams.ts`

**Dependencies:** RAG-001, RAG-002

**Details:**
- For each `data/raw/R1/exams/R1_*.pdf`:
  1. Read PDF as buffer
  2. Parse filename for metadata: `R1_V24.pdf` → year=2024, semester="V"
  3. Call `generateObject` with:
     - File part: `{ type: "file", mediaType: "application/pdf", data: pdfBuffer }`
     - System prompt with exam chunking instructions + kompetansemål
     - Schema: `examChunksSchema`
  4. Save output as `data/processed/R1/exams/R1_*_chunks.json`

**LLM prompt strategy:**

```
Du er en ekspert på norsk R1-matematikk. Analyser denne eksamens-PDF-en og konverter
den til strukturerte chunks.

For hver oppgave, lag to chunks:
1. `exam_question`: Selve oppgaveteksten
2. `solution`: Løsningsforslaget (hvis det finnes i dokumentet)

For hver chunk:
- `topic`: "Del X Oppgave Y" (f.eks. "Del 1 Oppgave 3")
- `content`: Full oppgavetekst/løsning i Markdown + LaTeX
- `exam_metadata`: Fyll inn year, semester, part, calculator basert på dokumentet
  - Del 1: uten hjelpemidler (calculator: false)
  - Del 2: med hjelpemidler (calculator: true)
- `competency_goals`: Relevante kompetansemål-koder

[Kompetansemål-tabell]

VIKTIG:
- Behold all matematisk notasjon nøyaktig i LaTeX-format
- Figurer/grafer: Beskriv dem i tekst (f.eks. "[Figur: Graf av f(x) med toppunkt i (2,5)]")
- Hold oppgave og løsning som separate chunks, men med samme topic
```

**Acceptance criteria:**
- 8 JSON files, one per exam
- Each exam produces pairs of (exam_question, solution) chunks
- All exam_metadata fields are populated correctly
- Estimated: 80-160 exam chunks total (10-20 oppgaver per eksamen × 2)

---

### RAG-006: Generate Embeddings + Load Database

**Description:** Read all chunk JSON files, generate embeddings in batches, insert into Supabase, and generate seed.sql as backup.

**Files to create:**
- `scripts/pipeline/embed-and-load.ts`

**Dependencies:** RAG-001, RAG-004, RAG-005

**Details:**

1. **Collect chunks**: Read all `*_chunks.json` from processed directories
2. **Add chapter field**: Curriculum chunks get chapter from filename (R1_Kap1 → "Kap1"), exam chunks get "Eksamen"
3. **Generate embeddings in batches**:
   - Use AI Gateway REST API: `POST https://ai-gateway.vercel.sh/v1/embeddings`
   - Batch size: 50 texts per request (stay under token limits)
   - Model: `openai/text-embedding-3-small`
   - Total: ~300-500 chunks → ~6-10 batches
4. **Insert into Supabase**:
   - Use `supabase.from("content_chunks").insert(...)` with service role client
   - Batch insert 50 rows at a time
   - Clear existing data first: `DELETE FROM content_chunks WHERE subject = 'R1'`
5. **Generate seed.sql**:
   - Write SQL INSERT statements to `supabase/seed.sql`
   - Same format as existing `generate-seed-embeddings.ts` output
   - This is the version-controlled backup of the processed data

**Acceptance criteria:**
- All chunks have 1536-dimensional embeddings
- All chunks are inserted into `content_chunks` table
- `supabase/seed.sql` is updated with real data
- Script reports total chunk count, breakdown by content_type, and any errors

---

### RAG-007: Orchestration Script + npm Scripts

**Description:** Create a single entry point that runs the full pipeline, and add npm scripts.

**Files to create:**
- `scripts/pipeline/run-pipeline.ts`

**Files to modify:**
- `package.json` (add scripts)

**Details:**

```typescript
// run-pipeline.ts
// 1. Strip HTML (RAG-003)
// 2. Process curriculum (RAG-004)
// 3. Process exams (RAG-005)
// 4. Embed and load (RAG-006)
```

**npm scripts to add:**
```json
{
  "pipeline": "tsx scripts/pipeline/run-pipeline.ts",
  "pipeline:strip": "tsx scripts/pipeline/strip-html.ts",
  "pipeline:curriculum": "tsx scripts/pipeline/process-curriculum.ts",
  "pipeline:exams": "tsx scripts/pipeline/process-exams.ts",
  "pipeline:load": "tsx scripts/pipeline/embed-and-load.ts"
}
```

**Acceptance criteria:**
- `npm run pipeline` runs the full pipeline end-to-end
- Individual steps can be run independently
- Script logs progress clearly (which step, which file, how many chunks)
- Non-zero exit code on failure

---

### RAG-008: Validation Script

**Description:** Verify the loaded data is correct and the RAG pipeline works end-to-end.

**Files to create:**
- `scripts/pipeline/validate.ts`

**Files to modify:**
- `package.json` (add `pipeline:validate` script)

**Details:**
- Query `content_chunks` and verify:
  - Total chunk count > 200
  - All 6 content_types are represented
  - All 8 chapters are represented (Kap1-Kap8)
  - Exam chunks have valid exam_metadata
  - No chunks with empty content or embeddings
  - Embeddings are 1536-dimensional
  - competency_goals are populated (at least 80% of chunks)
- Run a sample hybrid search query (e.g., "Hva er den deriverte av e^x?") and verify results
- Print summary report

**npm script:**
```json
{
  "pipeline:validate": "tsx scripts/pipeline/validate.ts"
}
```

**Acceptance criteria:**
- All validation checks pass
- Sample search returns relevant results
- Summary report printed to console

---

## Dependency Graph

```
RAG-001 (config)
  ↓
RAG-002 (schemas)
  ↓
RAG-003 (strip HTML) ──→ RAG-004 (process curriculum) ──┐
                                                          ├─→ RAG-006 (embed + load) → RAG-008 (validate)
                         RAG-005 (process exams) ────────┘

RAG-007 (orchestration) — depends on all above
```

## Execution Order

1. RAG-001 + RAG-002 (can be done together)
2. RAG-003 (strip HTML)
3. RAG-004 + RAG-005 (can run in parallel)
4. RAG-006 (embed and load)
5. RAG-007 (orchestration)
6. RAG-008 (validation)

## Estimated Output

| Content Type | Source | Estimated Chunks |
|-------------|--------|-----------------|
| theory | Textbook (8 chapters) | 100-150 |
| rule | Textbook (8 chapters) | 40-60 |
| example | Textbook (8 chapters) | 60-100 |
| exercise | Textbook (8 chapters) | 40-80 |
| exam_question | Exams (8 files) | 60-100 |
| solution | Exams (8 files) | 60-100 |
| **Total** | | **360-590** |

## Cost Estimate

| Operation | Model | Est. Tokens | Est. Cost |
|-----------|-------|-------------|-----------|
| 8 HTML chapters → chunks | Claude Sonnet 4.5 | ~400K input + ~200K output | ~$3-5 |
| 8 PDF exams → chunks | Claude Sonnet 4.5 | ~200K input + ~100K output | ~$1-3 |
| ~500 embeddings | text-embedding-3-small | ~100K tokens | ~$0.01 |
| **Total** | | | **~$4-8** |

## New Dependencies

| Package | Purpose |
|---------|---------|
| `dotenv` | Load `.env.local` in pipeline scripts |
| `cheerio` | HTML parsing for base64 stripping (lightweight, no browser needed) |
| `zod` | Peer dep of `ai` — needs explicit install for pipeline scripts |

> **Note:** `ai` (Vercel AI SDK) is already installed and provides `generateObject` + `gateway`.
