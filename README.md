# Mattelaereren

AI-powered math tutor for Norwegian upper secondary students, grounded in the R1 curriculum (LK20).

Students chat with an AI that retrieves relevant textbook content and exam questions via RAG (Retrieval-Augmented Generation), renders LaTeX math notation, and supports image upload for analysis of handwritten work.

## Stack

- **Framework:** Next.js 15 (App Router)
- **Database:** Supabase (PostgreSQL + pgvector + Auth + Storage)
- **AI:** Vercel AI SDK — GPT-OSS-120B (text chat), Gemini 3 Flash (image analysis)
- **Search:** Hybrid vector + full-text search with RRF reranking
- **Math rendering:** KaTeX
- **Hosting:** Vercel

## Features

- Chat interface with streaming responses
- RAG-grounded answers. Tested with 390 content chunks from 8 textbook chapters and 8 exams, which are not included (see Content)
- Hybrid search (semantic + keyword) for accurate retrieval
- Image upload for handwritten math analysis
- LaTeX rendering with KaTeX
- Conversation history with auto-generated titles
- Norwegian UI, Norwegian content

## Getting Started

### Prerequisites

- Node.js 20+
- Supabase project (with pgvector extension enabled)
- AI Gateway API key

### Setup

```bash
git clone https://github.com/atseland/Math-RAG.git
cd Math-RAG
npm install
```

Create `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
AI_GATEWAY_API_KEY=your_api_key
```

Run database migrations in Supabase SQL Editor:

```
supabase/migrations/001_initial_schema.sql
supabase/migrations/002_storage_bucket.sql
```

Seed the database:

```bash
# Option A: Run the content pipeline on your own files (requires AI Gateway credits)
npm run pipeline

# Option B: Generate demo seed data (8 sample chunks, requires AI Gateway key for embeddings)
npx tsx scripts/generate-seed-embeddings.ts > supabase/seed.sql
# Then run supabase/seed.sql in Supabase SQL Editor
```

Start the dev server:

```bash
npm run dev
```

## Content

The textbook chapters and exam sets used during development are not in this repository, because they are copyrighted. The pipeline expects curriculum chapters as HTML in `data/raw/R1/curriculum/R1_Kap*.html` and exams as PDF in `data/raw/R1/exams/`. Both folders are ignored by git.

## Content Pipeline

The pipeline converts raw R1 curriculum (HTML) and exam files (PDF) into structured, embedded chunks:

```bash
npm run pipeline            # Full pipeline
npm run pipeline:strip      # Strip base64 from HTML
npm run pipeline:curriculum # HTML chapters -> structured chunks (via Claude Sonnet 4.5)
npm run pipeline:exams      # PDF exams -> structured chunks (via Claude Sonnet 4.5)
npm run pipeline:load       # Generate embeddings + insert into Supabase
npm run pipeline:validate   # Verify loaded data + test search
```

## Scripts

```bash
npm run dev          # Development server
npm run build        # Production build
npm run typecheck    # TypeScript type checking
npm run lint         # ESLint
npm run test         # Vitest unit tests
```

## Project Structure

```
src/
  app/
    (auth)/          # Login, signup, password reset
    (app)/chat/      # Chat interface
    api/             # API routes (chat, conversations)
  components/chat/   # Chat UI components
  lib/
    ai/              # Model config, image analysis
    rag/             # Embedding, search, rerank, context
    supabase/        # Client/server Supabase utilities
scripts/pipeline/    # Content ingestion pipeline
supabase/migrations/ # Database schema
```

## License

Private. All rights reserved.
