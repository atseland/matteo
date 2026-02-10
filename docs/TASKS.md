# Task Breakdown: Mattelæreren MVP

## Overview

Implementation tasks for the Mattelæreren MVP — an AI-powered R1 math tutor for Norwegian upper secondary students. The app provides a RAG-powered chat interface with KaTeX math rendering, image analysis of handwritten work, and persistent conversation history. Built with Next.js, Supabase, and Vercel AI SDK.

## Assumptions

1. **Supabase project is created manually** — the developer creates the Supabase project (EU Frankfurt) via the dashboard before TASK-002.
2. **Embedding model**: OpenAI `text-embedding-3-small` (1536 dimensions). Can be swapped later via Vercel AI Gateway.
3. **Norwegian full-text search**: PostgreSQL `norwegian` text search configuration exists and is adequate. Validated in spike TASK-003.
4. **Content pipeline is external**: The `content_chunks` table is populated by a separate local pipeline. App development uses seed data until the pipeline delivers.
5. **Single developer**: Tasks are sequenced for a single developer. Parallelization notes are included for reference if more contributors join.
6. **Vercel AI SDK v4+**: Assumes the latest AI SDK with `streamText`, provider registry, and multi-provider support.

## External Dependency

> **Content Pipeline** runs locally via Claude Code agents. It transcribes R1 textbook HTML and exam PDFs into Markdown + LaTeX, chunks them, generates embeddings, and loads them into `content_chunks` in Supabase. This is NOT part of these tasks. The app consumes the finished database.

---

## Phase 1: Foundation & Risk Reduction

**Goal**: Set up the project, validate risky technical assumptions early, and have a working dev environment with seed data.
**Estimated Effort**: 3–4 days

### TASK-001: Initialize Next.js project with TypeScript

- **Description**: Create Next.js 15 project with App Router, TypeScript, ESLint, and Tailwind CSS. Configure `tsconfig.json` with path aliases (`@/`). Set up scripts for typecheck, lint, build.
- **Acceptance Criteria**:
  - `npm run dev` starts the dev server
  - `npm run build` succeeds
  - `npm run typecheck` passes
  - `npm run lint` passes
  - App Router structure in `src/app/`
- **Dependencies**: None
- **Complexity**: S
- **Files**: `package.json`, `tsconfig.json`, `next.config.ts`, `tailwind.config.ts`, `src/app/layout.tsx`, `src/app/page.tsx`

### TASK-002: Configure Supabase and Vercel AI SDK

- **Description**: Install and configure Supabase client (`@supabase/supabase-js`, `@supabase/ssr`) and Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/google`). Set up environment variables, create client utilities for both server and client components, create model configuration utility for GPT-OSS-120B and Gemini 3 Flash.
- **Acceptance Criteria**:
  - `.env.local` contains all required keys (Supabase URL/keys, OpenAI key, Google AI key)
  - `.env.example` exists with placeholder values
  - `.gitignore` excludes `.env.local`
  - Supabase client connects successfully (verified with a simple query)
  - Model config exports both models with correct provider/model IDs
- **Dependencies**: TASK-001
- **Complexity**: S
- **Files**: `.env.local`, `.env.example`, `.gitignore`, `src/lib/supabase/client.ts`, `src/lib/supabase/server.ts`, `src/lib/ai/models.ts`
- **Notes**: Merged the old TASK-002 and TASK-005 — both are config tasks with no reason to split.

### TASK-003: Spike — Validate KaTeX, Norwegian FTS, and embedding model

- **Description**: Build a throwaway test page that validates three risky unknowns before investing in the full implementation:
  1. **KaTeX rendering**: Render a set of R1-level LaTeX expressions (derivatives, integrals, fractions, summations, vectors, trig, limits) via `react-markdown` + `remark-math` + `rehype-katex`. Confirm no rendering failures.
  2. **Norwegian full-text search**: Insert sample Norwegian math text into a test table with `tsvector` using the `norwegian` config. Run `tsquery` searches and verify stemming/ranking works for math terms (e.g., "derivert", "grenseverdi", "polynom").
  3. **Embedding model**: Generate embeddings via `text-embedding-3-small` for sample Norwegian math queries. Verify dimensions, latency, and that cosine similarity produces sensible rankings.
- **Acceptance Criteria**:
  - All R1-level LaTeX samples render without KaTeX errors
  - Norwegian FTS returns relevant results for Norwegian math queries
  - Embedding generation works, returns 1536-dim vectors, latency < 500ms
  - Findings documented in a brief spike report (can be comments in the test file)
- **Dependencies**: TASK-002
- **Complexity**: M
- **Files**: `src/app/(dev)/spike/page.tsx` (temporary, deleted after spike)
- **Notes**: This is a **risk-reduction spike**. If KaTeX fails on certain expressions, we identify workarounds now. If Norwegian FTS is inadequate, we explore alternatives (e.g., custom dictionary, trigram index). The test page is disposable.

### TASK-004: Set up database schema, RLS, and seed data

- **Description**: Create SQL migration for all MVP tables: `profiles`, `conversations`, `messages`, `content_chunks`. Enable pgvector extension. Set up RLS policies. Create full-text search index (GIN) on `content_chunks`. Create a seed script with 5–10 sample chunks (different content types) with pre-computed embeddings, enabling development without the content pipeline.
- **Acceptance Criteria**:
  - All four tables created with correct columns and types
  - pgvector enabled, `embedding` column is `vector(1536)`
  - RLS enabled: users access only own profiles/conversations/messages; `content_chunks` read-only for authenticated users
  - `tsvector` column with GIN index on `content_chunks` for Norwegian FTS
  - Seed script inserts 5–10 chunks across all content types (theory, rule, example, exercise, exam_question, solution) with valid embeddings
  - `npm run seed` or `supabase db reset` populates data
  - Migration is version-controlled
- **Dependencies**: TASK-002, TASK-003 (spike informs FTS config choice)
- **Complexity**: M
- **Files**: `supabase/migrations/001_initial_schema.sql`, `supabase/seed.sql`
- **Notes**: Seed data is critical — it unblocks all subsequent development. Pre-compute embeddings by running the embedding utility from TASK-003 spike on sample texts.

### TASK-005: Set up Vitest and testing infrastructure

- **Description**: Install and configure Vitest for unit testing. Set up test utilities, Supabase client mocking, and a sample test.
- **Acceptance Criteria**:
  - `npm run test` runs Vitest
  - Sample test passes
  - Supabase client can be mocked in tests
- **Dependencies**: TASK-001
- **Complexity**: S
- **Files**: `vitest.config.ts`, `src/test/setup.ts`, `src/test/mocks/supabase.ts`

---

## Phase 2: Core Vertical Slice — Auth + Chat + RAG + KaTeX

**Goal**: Deliver the thinnest possible end-to-end slice: a user logs in, sends a math question, gets a streaming RAG-grounded response with rendered LaTeX. One conversation, no sidebar, no image upload yet.
**Estimated Effort**: 5–7 days

### TASK-006: Implement Supabase Auth — signup, login, logout

- **Description**: Create auth pages (signup, login) and auth logic using Supabase Auth with email/password. Implement middleware for session management via `@supabase/ssr`. Protect app routes — redirect unauthenticated users to `/login`. Create `profiles` row on signup via database trigger.
- **Acceptance Criteria**:
  - User can sign up with email/password
  - User can log in and log out
  - Session persists across page reloads (cookie-based via `@supabase/ssr`)
  - Unauthenticated users redirected to `/login`
  - After login, user redirected to `/chat`
  - `profiles` row auto-created on signup
- **Dependencies**: TASK-004
- **Complexity**: M
- **Files**: `src/app/(auth)/login/page.tsx`, `src/app/(auth)/signup/page.tsx`, `src/middleware.ts`, `src/lib/supabase/middleware.ts`, `supabase/migrations/002_auth_trigger.sql`
- **Notes**: Keep auth pages minimal — functional, not polished. Styling comes in Phase 5.

### TASK-007: Implement RAG pipeline — embedding, hybrid search, re-ranking, context assembly

- **Description**: Build the full RAG backend as a single vertical slice:
  1. **Embedding utility**: Function that takes text, returns vector via `text-embedding-3-small`.
  2. **Hybrid search**: Supabase RPC functions for pgvector cosine similarity + full-text search. Both run in parallel.
  3. **Re-ranking**: Reciprocal rank fusion to merge results from both searches into a single ordered list.
  4. **Context assembly**: Construct the LLM prompt with system instructions (role, language, grounding rules, LaTeX rules), retrieved chunks with metadata, and conversation history (last N messages).
- **Acceptance Criteria**:
  - Embedding function returns 1536-dim vector
  - Vector search returns top-N chunks by similarity
  - Full-text search returns top-N chunks by ts_rank (Norwegian config)
  - RRF re-ranking produces single ordered list; top-K configurable (default 5)
  - Context assembler produces well-structured prompt string
  - System prompt includes: Norwegian language, grounding constraint, LaTeX rules, source citation instruction, reasoning effort set to `medium`
  - Unit tests for re-ranking logic and context assembly
- **Dependencies**: TASK-004, TASK-002
- **Complexity**: L
- **Files**: `src/lib/rag/embedding.ts`, `src/lib/rag/search.ts`, `src/lib/rag/rerank.ts`, `src/lib/rag/context.ts`, `src/lib/rag/rerank.test.ts`, `supabase/migrations/003_search_functions.sql`
- **Notes**: This is the core intellectual challenge of the app. The re-ranking strategy (RRF) is simple and proven — no need for a dedicated re-ranker model in MVP. Test with seed data.

### TASK-008: Build end-to-end chat — API route + UI + KaTeX rendering

- **Description**: Build the complete chat vertical slice in one task:
  1. **Chat API** (`POST /api/chat`): Authenticated endpoint that accepts `{ conversationId, message }`, runs the RAG pipeline, streams response from GPT-OSS-120B via Vercel AI SDK `streamText`. Saves user + assistant messages to DB. Returns source references.
  2. **Conversation API** (`POST /api/conversations`, `GET /api/conversations/[id]/messages`): Create conversation, get messages. Minimal — just enough for one conversation to work.
  3. **Chat UI**: Message list with user/assistant bubbles, text input with send button, streaming token display, auto-scroll.
  4. **Markdown + KaTeX rendering**: `react-markdown` + `remark-math` + `rehype-katex` pipeline for assistant messages.
  5. **Source references**: Display source chips below assistant messages.
- **Acceptance Criteria**:
  - User can type a math question and receive a streaming response
  - Response is grounded in seed data (RAG chunks appear in context)
  - LaTeX renders correctly (inline and display) in assistant messages
  - Source references appear below each assistant message
  - Messages are saved to database and persist on page reload
  - Markdown formatting works (headings, lists, bold, code)
  - Input disabled while streaming
  - Auto-scroll to latest message
- **Dependencies**: TASK-006, TASK-007
- **Complexity**: L
- **Files**: `src/app/api/chat/route.ts`, `src/app/api/conversations/route.ts`, `src/app/api/conversations/[id]/messages/route.ts`, `src/app/(app)/chat/[id]/page.tsx`, `src/components/chat/MessageList.tsx`, `src/components/chat/MessageBubble.tsx`, `src/components/chat/ChatInput.tsx`, `src/components/chat/MarkdownRenderer.tsx`, `src/components/chat/SourceReferences.tsx`
- **Notes**: This is the **core vertical slice** — the first time the app does what it's supposed to do. Large task, but all pieces are tightly coupled and testing them in isolation would be artificial. After this task, you have a working (if minimal) product.

---

## Phase 3: Image Analysis Vertical Slice

**Goal**: A user can upload a photo of handwritten math work and receive analysis/feedback. Second end-to-end slice.
**Estimated Effort**: 2–3 days

### TASK-009: Implement image upload and storage

- **Description**: Create image upload flow: client-side file picker with validation (JPEG/PNG, max 10MB), upload to Supabase Storage in a per-user path (`user_id/`). Set up Storage bucket with access policies. Return URL for backend use.
- **Acceptance Criteria**:
  - User can select an image file (JPEG, PNG)
  - Client-side validation rejects wrong type or >10MB
  - Image uploads to Supabase Storage under `user_id/` prefix
  - Storage bucket policy: users can only read/write their own files
  - Upload returns a URL the backend can use to fetch the image
- **Dependencies**: TASK-006
- **Complexity**: M
- **Files**: `src/lib/storage/upload.ts`, `src/components/chat/ImageUpload.tsx`

### TASK-010: Implement image analysis and integrate into chat

- **Description**: Extend the chat API and UI to handle image messages:
  1. **API**: When `imageUrl` is present in the request, route to Gemini 3 Flash instead of GPT-OSS-120B. Send image + text prompt to the multimodal model. Stream response.
  2. **UI**: Add upload button (paperclip icon) to chat input. Show image preview before sending. Display uploaded image as thumbnail in user message bubble. Click to view full-size.
- **Acceptance Criteria**:
  - Upload button visible next to send button
  - Selected image shows as preview before sending
  - Chat API routes to Gemini 3 Flash when image is present
  - Response streams back and renders with KaTeX
  - Image thumbnail appears in user message
  - Click thumbnail to view full-size
  - Image URL saved in `messages` table
- **Dependencies**: TASK-008, TASK-009
- **Complexity**: M
- **Files**: `src/app/api/chat/route.ts` (update), `src/lib/ai/image-analysis.ts`, `src/components/chat/ChatInput.tsx` (update), `src/components/chat/MessageBubble.tsx` (update)
- **Notes**: The multimodal prompt for Gemini should instruct: identify mathematical errors, comment on approach/reasoning, respond in Norwegian, use standard LaTeX.

---

## Phase 4: Conversation Management

**Goal**: Full multi-conversation support with sidebar, history, and lifecycle management.
**Estimated Effort**: 2–3 days

### TASK-011: Build conversation sidebar and management

- **Description**: Create sidebar with conversation list, new conversation button, delete with confirmation, and conversation switching. Add auto-generated titles based on first message. Implement `GET /api/conversations` (list) and `DELETE /api/conversations/[id]`.
- **Acceptance Criteria**:
  - Sidebar shows conversations sorted by most recent
  - "New conversation" button creates a conversation and navigates to it
  - Clicking a conversation loads its messages
  - Delete with confirmation dialog removes conversation and messages
  - Titles auto-generated from first user message (truncated to ~50 chars)
  - Active conversation highlighted in sidebar
- **Dependencies**: TASK-008
- **Complexity**: M
- **Files**: `src/components/chat/Sidebar.tsx`, `src/app/(app)/chat/layout.tsx`, `src/app/api/conversations/route.ts` (update — add GET/DELETE)

### TASK-012: Create empty state and example prompts

- **Description**: When a new or empty conversation is opened, show a welcome message in Norwegian explaining what Mattelæreren can do, and 3–4 clickable example prompts.
- **Acceptance Criteria**:
  - Empty conversation shows welcome message in Norwegian
  - 3–4 example prompts displayed as clickable buttons (e.g., "Forklar den deriverte", "Hva er kjerneregelen?", "Hvordan løser jeg $\int x^2 dx$?")
  - Clicking a prompt sends it as the first message
- **Dependencies**: TASK-008
- **Complexity**: S
- **Files**: `src/components/chat/EmptyState.tsx`

### TASK-013: Add password reset flow

- **Description**: Implement password reset via Supabase Auth email flow. Create reset request page and password update page.
- **Acceptance Criteria**:
  - User can request password reset via email from login page
  - User receives email with reset link
  - User can set new password via the link
  - Redirected to login after successful reset
- **Dependencies**: TASK-006
- **Complexity**: S
- **Files**: `src/app/(auth)/reset-password/page.tsx`, `src/app/(auth)/update-password/page.tsx`

---

## Phase 5: Polish & Hardening

**Goal**: Production-quality UX, security, error handling, and responsive design.
**Estimated Effort**: 3–4 days

### TASK-014: Responsive design pass

- **Description**: Ensure the entire app works on viewports from 320px to desktop. Sidebar collapses to hamburger on mobile. Auth pages, chat, and image upload are all touch-friendly.
- **Acceptance Criteria**:
  - All pages usable on 320px viewport width
  - Sidebar collapses to hamburger menu on mobile (<768px)
  - No horizontal overflow on any page
  - Touch targets >= 44px
  - Chat input area stays fixed at bottom on mobile
  - Image upload works on mobile (camera access)
- **Dependencies**: TASK-011, TASK-010
- **Complexity**: M
- **Files**: Various component updates (Sidebar, ChatInput, auth pages)

### TASK-015: Error handling and loading states

- **Description**: Add comprehensive error handling and loading UX across the app. User-friendly Norwegian error messages. Retry buttons for network failures. Loading skeletons for async content.
- **Acceptance Criteria**:
  - Chat API errors → friendly Norwegian message + retry option
  - Network errors → "Noe gikk galt. Prøv igjen." with retry button
  - Rate limit exceeded → informative message with wait time
  - Loading skeleton for conversation list
  - Loading indicator for message history
  - Streaming indicator (animated dots) during LLM response
  - No unhandled promise rejections in console
  - No blank screens on any error state
- **Dependencies**: TASK-008, TASK-010, TASK-011
- **Complexity**: M
- **Files**: `src/components/ui/ErrorMessage.tsx`, `src/components/ui/LoadingState.tsx`, various component updates

### TASK-016: Rate limiting on API routes

- **Description**: Add per-user rate limiting to chat and image upload API routes. Limits configurable via environment variables.
- **Acceptance Criteria**:
  - Chat endpoint: configurable limit (default 30 messages/hour per user)
  - Image upload: configurable limit (default 10 uploads/hour per user)
  - Rate limit exceeded returns HTTP 429 with JSON error and retry-after info
  - Limits stored in environment variables
- **Dependencies**: TASK-008
- **Complexity**: S
- **Files**: `src/lib/rate-limit.ts`, `src/app/api/chat/route.ts` (update)
- **Notes**: For MVP, in-memory rate limiting (e.g., Map with sliding window) is sufficient. Redis-backed rate limiting is a future optimization.

### TASK-017: Security hardening

- **Description**: Harden the application for production: Content Security Policy headers, input sanitization, image upload content-type verification (not just extension), verify no secrets in client bundles.
- **Acceptance Criteria**:
  - CSP headers configured in `next.config.ts` (allow KaTeX fonts, Supabase, AI providers)
  - User text input sanitized before DB insertion
  - Image uploads verified by MIME type / magic bytes, not just file extension
  - `npm run build` → no API keys in client-side chunks (verified via search in `.next/`)
  - XSS protection in markdown rendering (rehype-sanitize or equivalent)
- **Dependencies**: TASK-008, TASK-009
- **Complexity**: M
- **Files**: `next.config.ts` (update), `src/lib/validation.ts`, `src/components/chat/MarkdownRenderer.tsx` (update)
- **Notes**: CSP for KaTeX is non-trivial — KaTeX uses inline styles and custom fonts. Test thoroughly.

---

## Phase 6: Testing & Deployment

**Goal**: Verified, deployed application ready for pilot.
**Estimated Effort**: 2–3 days

### TASK-018: Integration tests for core flows

- **Description**: Write integration tests covering the critical user journeys:
  1. Signup → login → access chat
  2. Send text message → receive streaming RAG response → verify source references
  3. Upload image → receive multimodal analysis
  4. Create/switch/delete conversations
  5. RLS: verify user cannot access another user's data
- **Acceptance Criteria**:
  - All five flows have passing tests
  - Tests use seed data for RAG assertions
  - RLS test confirms cross-user access is denied
  - `npm run test` passes all tests
- **Dependencies**: TASK-008, TASK-010, TASK-011
- **Complexity**: L
- **Files**: `src/test/integration/auth.test.ts`, `src/test/integration/chat.test.ts`, `src/test/integration/image.test.ts`, `src/test/integration/conversations.test.ts`, `src/test/integration/rls.test.ts`

### TASK-019: Configure Vercel deployment

- **Description**: Connect repository to Vercel, configure environment variables for production, verify build and deployment. Set up preview deployments for PRs.
- **Acceptance Criteria**:
  - Vercel project linked to git repo
  - All environment variables set in Vercel dashboard
  - Production deployment succeeds
  - App accessible via Vercel URL
  - Preview deployments work for branches
- **Dependencies**: TASK-001
- **Complexity**: S
- **Files**: `vercel.json` (if needed)
- **Notes**: Can be done early and incrementally updated. Listed here because final verification happens at the end.

### TASK-020: Production readiness check

- **Description**: Final end-to-end validation against all MVP acceptance criteria from the PRD. Test with real content pipeline data if available, otherwise seed data.
- **Acceptance Criteria**:
  - All 11 PRD acceptance criteria verified:
    1. Signup/login/logout with email/password
    2. Text question → correct, curriculum-grounded answer
    3. Correctly rendered KaTeX mathematics
    4. Source references in answers
    5. Image upload → feedback on handwritten work
    6. Persistent chat history across sessions
    7. Create/switch/delete conversations
    8. Usable on mobile (>=320px) and desktop
    9. RLS: no cross-user data access
    10. Deployed and accessible via public URL
    11. Latency within targets (text <5s p95, image <10s p95)
  - No console errors in production build
  - Lighthouse performance score >80 on mobile
- **Dependencies**: All previous tasks
- **Complexity**: M
- **Files**: None (verification only)

---

## Dependency Graph

```
TASK-001 (Next.js init)
  ├── TASK-002 (Supabase + AI SDK config)
  │     └── TASK-003 (Spike: KaTeX, FTS, embeddings)
  │           └── TASK-004 (DB schema + seed data)
  │                 ├── TASK-006 (Auth)
  │                 │     ├── TASK-009 (Image upload)
  │                 │     └── TASK-013 (Password reset)
  │                 └── TASK-007 (RAG pipeline) ← also depends on TASK-002
  │                       └── TASK-008 (Chat vertical slice) ← depends on TASK-006 + TASK-007
  │                             ├── TASK-010 (Image analysis) ← also depends on TASK-009
  │                             ├── TASK-011 (Sidebar)
  │                             ├── TASK-012 (Empty state)
  │                             ├── TASK-015 (Error handling)
  │                             ├── TASK-016 (Rate limiting)
  │                             └── TASK-018 (Integration tests)
  ├── TASK-005 (Vitest)
  └── TASK-019 (Vercel deploy)

TASK-014 (Responsive) ← TASK-011, TASK-010
TASK-017 (Security) ← TASK-008, TASK-009
TASK-020 (Prod readiness) ← All tasks
```

## Critical Path

```
TASK-001 → TASK-002 → TASK-003 → TASK-004 → TASK-006 → TASK-007 → TASK-008
```

7 tasks to a working chat with RAG and KaTeX. This is the minimum path to proving the product works.

## Parallelization Opportunities

| After... | Can run in parallel |
|----------|-------------------|
| TASK-001 | TASK-002, TASK-005, TASK-019 |
| TASK-006 | TASK-007, TASK-009, TASK-013 |
| TASK-008 | TASK-010, TASK-011, TASK-012, TASK-015, TASK-016 |
| TASK-011 + TASK-010 | TASK-014, TASK-017, TASK-018 |

---

## Risk Register

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| KaTeX fails on certain R1 LaTeX expressions | High | Low | TASK-003 spike validates all R1 math upfront. Fallback: display raw LaTeX in monospace. |
| Norwegian FTS stemming inadequate for math terms | Medium | Medium | TASK-003 spike tests this. Fallback: trigram index (`pg_trgm`) or custom dictionary. |
| GPT-OSS-120B produces mathematically incorrect answers | High | Medium | RAG grounding + strict system prompt. Sampling-based QA during TASK-020. No full mitigation possible — inherent LLM risk. |
| Gemini 3 Flash poor at reading handwriting | Medium | Medium | Test with real student handwriting samples during TASK-010. Fallback: prompt engineering, or swap model. |
| Supabase pgvector search too slow | Medium | Low | Pilot is 150 users. Add HNSW index if needed. Monitor in TASK-020. |
| KaTeX CSS conflicts with Tailwind | Medium | Medium | Discovered in TASK-003 spike. Fix with CSS isolation or KaTeX class prefix. |
| Vercel AI SDK doesn't support GPT-OSS-120B | High | Low | Verify in TASK-002. Fallback: use OpenAI-compatible API directly. |
| Content pipeline delivers late — no real data for testing | Medium | Medium | Seed data (TASK-004) unblocks all development. Real data only needed for TASK-020 final validation. |

---

## Recommendations

1. **Do the spike first (TASK-003)**. KaTeX rendering and Norwegian FTS are the two biggest "will this actually work?" unknowns. A few hours upfront saves days of rework.

2. **Invest in good seed data (TASK-004)**. The quality of your dev/test experience depends on having realistic chunks. Include real R1 math content — hand-transcribe 5–10 chunks from the textbook if needed.

3. **TASK-008 is the make-or-break task**. It's large but deliberately so — splitting chat API, chat UI, and KaTeX rendering into separate tasks creates artificial boundaries. Build the thinnest possible slice that proves the product works, then iterate.

4. **Deploy early (TASK-019)**. Set up Vercel right after TASK-001. Deploy continuously — don't wait until the end. Catches environment-specific issues early.

5. **Don't over-polish auth pages**. Login/signup are commodity features. Keep them minimal in Phase 2, style them in Phase 5. Spend your energy on the chat experience.

6. **Test with real handwriting early**. Take photos of actual student work and test Gemini 3 Flash's ability to read it during TASK-010. If quality is poor, you'll want time to tune prompts or explore alternatives.
