# Mattelæreren — Project CLAUDE.md

## Stack

- **Framework:** Next.js 15 (App Router, React Server Components by default)
- **Database:** Supabase (PostgreSQL + pgvector + Auth + Storage) — EU Frankfurt
- **AI SDK:** Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/google`)
- **Models:** GPT-OSS-120B (text chat, reasoning effort: medium), Gemini 3 Flash (image analysis)
- **Math rendering:** KaTeX via `react-markdown` + `remark-math` + `rehype-katex`
- **Hosting:** Vercel

## Verification Commands

```bash
npm run typecheck     # TypeScript type checking
npm run lint          # ESLint
npm run test          # Vitest unit tests
npm run build         # Production build (catches SSR issues)
```

## File Structure

```
Math-RAG/
├── CLAUDE.md                  # This file
├── PROSJEKTBESKRIVELSE.md     # Original project description (Norwegian)
├── docs/
│   ├── PRD.md                 # Product Requirements Document
│   └── TASKS.md               # Implementation task breakdown
├── data/
│   └── raw/R1/               # Source files (NOT part of the app)
│       ├── curriculum/        # 8 HTML chapter files
│       └── exams/             # 8 PDF exam files
├── supabase/
│   ├── migrations/            # SQL migrations (version-controlled)
│   └── seed.sql               # Seed data for development
└── src/                       # Application source (Next.js)
    ├── app/
    │   ├── (auth)/            # Login, signup, password reset
    │   ├── (app)/             # Protected app routes (chat)
    │   └── api/               # API routes (chat, conversations)
    ├── components/
    │   ├── chat/              # Chat UI components
    │   └── ui/                # Shared UI components
    ├── lib/
    │   ├── ai/                # Model config, image analysis
    │   ├── rag/               # Embedding, search, rerank, context
    │   ├── supabase/          # Client/server Supabase utilities
    │   └── storage/           # Image upload utilities
    └── test/                  # Test setup and mocks
```

## Key Rules

- **Server Components by default** — only use `'use client'` when needed (interactivity, hooks, browser APIs)
- **No secrets in client code** — all API keys via environment variables, LLM calls via API routes only
- **LaTeX discipline** — LLM produces standard LaTeX only (`$...$`, `$$...$$`). KaTeX renders. No custom math rendering.
- **RLS everywhere** — all user-data tables must have Row Level Security policies
- **Norwegian UI** — user-facing text in Norwegian, code/docs/comments in English
- **Content pipeline is separate** — `data/raw/` is for local transcription work, not part of the deployed app. Do NOT read large HTML/PDF files from this directory during normal development.
- **Dual-model routing** — text queries go to GPT-OSS-120B, image queries go to Gemini 3 Flash. Routing is based on presence of `imageUrl` in the chat request.

## Environment Variables

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
AI_GATEWAY_API_KEY=
AI_GATEWAY_URL=
```

## Task Workflow

- Tasks are defined in `docs/TASKS.md` (TASK-001 through TASK-020)
- Work on one task at a time, in dependency order
- Commit format: `feat(TASK-XXX): short description`
- Run all verification commands before marking a task complete
