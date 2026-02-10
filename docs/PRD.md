# Mattelæreren — Product Requirements Document

> **Version:** 1.0 | **Status:** Draft | **Date:** 2026-02-10

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Problem Statement](#problem-statement)
3. [Goals & Success Metrics](#goals--success-metrics)
4. [User Personas & Use Cases](#user-personas--use-cases)
5. [MVP Scope — Phase 1](#mvp-scope--phase-1)
6. [Functional Requirements](#functional-requirements)
7. [Non-Functional Requirements](#non-functional-requirements)
8. [Technical Architecture](#technical-architecture)
9. [Data Model](#data-model)
10. [API Design](#api-design)
11. [Content Pipeline (External Dependency)](#content-pipeline-external-dependency)
12. [RAG Architecture](#rag-architecture)
13. [Chat Interface UX](#chat-interface-ux)
14. [Security & Compliance](#security--compliance)
15. [Risks & Mitigations](#risks--mitigations)
16. [Milestones & Phasing](#milestones--phasing)
17. [Open Questions](#open-questions)
18. [Appendix](#appendix)

---

## Executive Summary

**Mattelæreren** is an AI-powered learning platform for Norwegian upper secondary mathematics. Students interact with a chat interface that provides curriculum-grounded answers using RAG (Retrieval-Augmented Generation) against a curated content library. The platform supports image upload for analysis of handwritten work and renders mathematics using KaTeX.

The MVP targets **R1** (Matematikk for realfag, first year) and is designed as a commercial SaaS product aimed at Norwegian upper secondary students and schools. Initial pilot: one school, ~150 math students.

---

## Problem Statement

Norwegian upper secondary math students lack access to on-demand, curriculum-aligned help outside classroom hours. Existing solutions are either generic (not aligned with LK20 curriculum), expensive (private tutoring), or unreliable (general-purpose AI that hallucinates math). Students need a patient, always-available math tutor that is anchored in their actual syllabus and can understand their handwritten work.

---

## Goals & Success Metrics

### Primary Goals

1. Deliver accurate, curriculum-grounded math help for R1 students via chat
2. Support image-based analysis of handwritten student work
3. Validate product-market fit with a single-school pilot (~150 students)

### Success Metrics

| Metric | Target | Measurement |
|--------|--------|-------------|
| Mathematical accuracy | >95% correct answers on R1 topics | Manual review of sampled responses |
| Source grounding | >90% of answers include curriculum references | Automated check for source citations |
| Image analysis usefulness | >80% of image-based feedback rated helpful | User feedback survey |
| Chat engagement | >60% of pilot students use chat weekly | Analytics |
| Response latency (text) | p95 < 5s | Server-side logging |
| Response latency (image) | p95 < 10s | Server-side logging |

---

## User Personas & Use Cases

### Persona 1: R1 Student (Primary)

- **Age:** 16–18
- **Context:** Taking R1 at a Norwegian upper secondary school
- **Needs:** Help understanding concepts, checking their work, practicing for exams
- **Behavior:** Uses mobile and laptop, studies evenings and weekends, prefers quick answers

### Persona 2: Math Teacher (Secondary)

- **Context:** Teaching R1, wants a supplementary tool for students
- **Needs:** A tool students can use independently that stays on-curriculum
- **Behavior:** Recommends the tool, may review student usage patterns (future phase)

### Use Cases

| ID | Use Case | Priority |
|----|----------|----------|
| UC-1 | Student asks a conceptual question about R1 topic and gets a curriculum-grounded answer with LaTeX-rendered math | P0 |
| UC-2 | Student uploads photo of handwritten work and gets feedback on errors and approach | P0 |
| UC-3 | Student gets references/links to relevant curriculum sections in answers | P0 |
| UC-4 | Student accesses persistent chat history across sessions | P1 |
| UC-5 | Student signs up and authenticates with email/password | P0 |
| UC-6 | Student uses the platform on mobile and desktop | P1 |

---

## MVP Scope — Phase 1

### In Scope

1. **Content pipeline** (external, local): Transcription of R1 textbook (8 chapters) and exams (8 PDFs) to Markdown + LaTeX, loaded into RAG database
2. **Chat interface** with RAG-driven answers for R1 curriculum
3. **Image upload** for handwritten solution analysis (multimodal)
4. **KaTeX rendering** of mathematics in chat
5. **Authentication** with Supabase Auth (email/password)
6. **Per-student chat history** (persistent across sessions)
7. **Responsive design** (mobile + desktop)

### Out of Scope (Future Phases)

| Feature | Phase |
|---------|-------|
| Wiki interface with interactive curriculum | 2 |
| AI-generated original curriculum content | 2 |
| GeoGebra CAS integration | 2 |
| Interactive graphs with sliders | 2 |
| Math animations (Manim / web-native) | 2 |
| Payment/subscription system | 3 |
| Feide authentication (national school SSO) | 3 |
| Exam mode / export functionality | 3 |
| Additional subjects (1P, 1T, 2P, R2) | 3 |
| Teacher admin dashboard | 3 |

---

## Functional Requirements

### FR-1: Chat Interface

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-1.1 | User can send text messages and receive streaming AI responses | P0 |
| FR-1.2 | Responses are grounded in RAG-retrieved curriculum content | P0 |
| FR-1.3 | Responses include source references (chapter, section, content type) | P0 |
| FR-1.4 | Mathematics in responses is rendered via KaTeX (inline `$...$`, display `$$...$$`) | P0 |
| FR-1.5 | Chat supports markdown formatting (headings, lists, code blocks) | P1 |
| FR-1.6 | User can start new conversations and switch between them | P1 |
| FR-1.7 | Chat history is persistent and accessible across sessions | P1 |
| FR-1.8 | Responses stream token-by-token for perceived performance | P1 |

### FR-2: Image Upload & Analysis

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-2.1 | User can upload an image (photo of handwritten work) in the chat | P0 |
| FR-2.2 | System analyzes the image using multimodal LLM (Gemini 3 Flash) | P0 |
| FR-2.3 | System identifies mathematical errors in the handwritten work | P0 |
| FR-2.4 | System provides feedback on mathematical approach and reasoning | P1 |
| FR-2.5 | Supported formats: JPEG, PNG. Max file size: 10MB | P0 |
| FR-2.6 | Images are stored securely per-user in Supabase Storage | P1 |

### FR-3: Authentication & User Management

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-3.1 | User can sign up with email and password | P0 |
| FR-3.2 | User can log in and log out | P0 |
| FR-3.3 | Password reset via email | P1 |
| FR-3.4 | Authenticated routes are protected; unauthenticated users are redirected to login | P0 |
| FR-3.5 | Session management via Supabase Auth (JWT) | P0 |

### FR-4: RAG & Search

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-4.1 | User queries are embedded and searched against pgvector (semantic search) | P0 |
| FR-4.2 | Full-text search (BM25) runs in parallel with vector search | P0 |
| FR-4.3 | Results from both searches are combined and re-ranked | P0 |
| FR-4.4 | Top-K relevant chunks are injected into the LLM context | P0 |
| FR-4.5 | Each chunk carries metadata (subject, chapter, topic, content type, competency goal) | P0 |
| FR-4.6 | LLM system prompt instructs the model to only answer based on retrieved context | P0 |

---

## Non-Functional Requirements

| ID | Requirement | Target |
|----|-------------|--------|
| NFR-1 | Response latency (text query, p95) | < 5 seconds |
| NFR-2 | Response latency (image analysis, p95) | < 10 seconds |
| NFR-3 | Uptime | 99.5% (excl. planned maintenance) |
| NFR-4 | Concurrent users | Support 150 students (pilot) |
| NFR-5 | Mobile responsiveness | Fully usable on screen widths >= 320px |
| NFR-6 | Accessibility | WCAG 2.1 AA for core chat functionality |
| NFR-7 | Data residency | All personal data stored in EU (Frankfurt) |
| NFR-8 | LLM data usage | No user data used for model training |
| NFR-9 | Browser support | Latest 2 versions of Chrome, Safari, Firefox, Edge |
| NFR-10 | LaTeX rendering coverage | All R1-level math (derivatives, integrals, trig, algebra, vectors) |

---

## Technical Architecture

### Stack Overview

```
┌─────────────────────────────────────────────────┐
│                   Frontend                       │
│            Next.js (App Router)                  │
│         Hosted on Vercel                         │
├─────────────────────────────────────────────────┤
│                API Routes                        │
│   /api/chat    /api/upload    /api/auth          │
├─────────────────────────────────────────────────┤
│              Vercel AI Gateway                   │
│    ┌──────────────┐  ┌──────────────────┐       │
│    │ GPT-OSS-120B │  │ Gemini 3 Flash   │       │
│    │ (text chat)  │  │ (image analysis) │       │
│    └──────────────┘  └──────────────────┘       │
├─────────────────────────────────────────────────┤
│              Supabase (EU - Frankfurt)           │
│  ┌──────────┐ ┌────────┐ ┌────────┐ ┌───────┐  │
│  │PostgreSQL│ │pgvector│ │  Auth  │ │Storage│  │
│  │  + RLS   │ │        │ │        │ │       │  │
│  └──────────┘ └────────┘ └────────┘ └───────┘  │
└─────────────────────────────────────────────────┘
```

### Dual-Model Strategy

| Model | Provider | Use Case | Input | Output |
|-------|----------|----------|-------|--------|
| GPT-OSS-120B | OpenAI (via Vercel AI Gateway) | Text chat, RAG responses | Text + RAG context | Text (Markdown + LaTeX) |
| Gemini 3 Flash | Google (via Vercel AI Gateway) | Handwritten work analysis | Image + text prompt | Text (Markdown + LaTeX) |

**Reasoning effort** (GPT-OSS-120B): Fixed at `medium` for MVP. Dynamic reasoning based on question classification is deferred to a future phase.

**Model abstraction**: Vercel AI Gateway abstracts provider and model, allowing model swaps without code changes.

### LaTeX Rendering Pipeline

```
LLM output (Markdown + LaTeX)
  → remark-math (parse $...$ and $$...$$)
  → rehype-katex (render to HTML)
  → React component
```

**Critical rule**: The LLM system prompt explicitly instructs the model to produce only standard LaTeX syntax. No custom rendering, CSS, or parsing logic. KaTeX handles all rendering.

### Key Libraries

| Library | Purpose |
|---------|---------|
| `ai` | Vercel AI SDK for streaming and model abstraction |
| `@ai-sdk/openai` | OpenAI provider for Vercel AI SDK (GPT-OSS-120B) |
| `@ai-sdk/google` | Google provider for Vercel AI SDK (Gemini 3 Flash) |
| `remark-math` | Parse LaTeX delimiters in Markdown |
| `rehype-katex` | Render LaTeX to HTML via KaTeX |
| `react-markdown` | Render Markdown in React |
| `@supabase/supabase-js` | Supabase client (auth, DB, storage) |
| `@supabase/ssr` | Server-side Supabase auth for Next.js |

---

## Data Model

### Tables

#### `profiles`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK, FK → auth.users) | User ID from Supabase Auth |
| display_name | text | User display name |
| created_at | timestamptz | Account creation timestamp |

#### `conversations`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Conversation ID |
| user_id | uuid (FK → profiles) | Owner |
| title | text | Auto-generated or user-set title |
| created_at | timestamptz | Creation timestamp |
| updated_at | timestamptz | Last activity timestamp |

#### `messages`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Message ID |
| conversation_id | uuid (FK → conversations) | Parent conversation |
| role | text | `user` \| `assistant` |
| content | text | Message content (Markdown + LaTeX) |
| sources | jsonb | Array of source references (chunk IDs, metadata) |
| image_url | text (nullable) | URL to uploaded image in Supabase Storage |
| created_at | timestamptz | Timestamp |

#### `content_chunks`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Chunk ID |
| subject | text | Subject code (e.g., `R1`) |
| chapter | text | Chapter identifier |
| topic | text | Topic/section name |
| content_type | text | `theory` \| `rule` \| `example` \| `exercise` \| `exam_question` \| `solution` |
| content | text | Chunk text (Markdown + LaTeX) |
| embedding | vector(1536) | Vector embedding |
| fts | tsvector | Generated full-text search vector (Norwegian config) |
| competency_goals | text[] | Related competency goal codes |
| exam_metadata | jsonb (nullable) | Year, semester, part, calculator-allowed (for exam content) |
| created_at | timestamptz | Timestamp |

### Row Level Security (RLS)

- `profiles`: Users can only read/update their own profile
- `conversations`: Users can only CRUD their own conversations
- `messages`: Users can only CRUD messages in their own conversations
- `content_chunks`: Read-only for all authenticated users (shared knowledge base)

---

## API Design

### `POST /api/chat`

Handles text-based chat with RAG.

**Request:**
```json
{
  "conversationId": "uuid",
  "message": "Hva er den deriverte av e^x?",
  "imageUrl": null
}
```

**Response:** Server-Sent Events (SSE) stream with:
- Token-by-token text content
- Final message with source references

**Flow:**
1. Authenticate user via Supabase session
2. Save user message to `messages` table
3. Embed user query
4. Hybrid search: pgvector similarity + full-text search on `content_chunks`
5. Re-rank and select top-K chunks
6. Construct LLM prompt with system instructions + retrieved chunks + conversation history
7. Stream response from GPT-OSS-120B via Vercel AI Gateway
8. Save assistant message with sources to `messages` table

### `POST /api/chat` (with image)

Handles image upload + analysis.

**Flow:**
1. Client uploads image to Supabase Storage → gets `imageUrl`
2. Sends chat request with `imageUrl`
3. Backend routes to Gemini 3 Flash (multimodal) instead of GPT-OSS-120B
4. Image + text prompt sent to Gemini 3 Flash
5. Response streamed back as above

### `GET /api/conversations`

Returns user's conversation list (title, last message preview, timestamp).

### `GET /api/conversations/[id]/messages`

Returns messages for a conversation with pagination.

### `POST /api/conversations`

Creates a new conversation.

### `DELETE /api/conversations/[id]`

Deletes a conversation and its messages.

---

## Content Pipeline (External Dependency)

> The content pipeline runs **locally** via Claude Code agents. It is NOT part of the application. The app consumes the finished RAG database in Supabase.

### Input Sources

| Source | Format | Count | Description |
|--------|--------|-------|-------------|
| R1 Textbook | HTML (SingleFile) | 8 chapters | MathJax CHTML rendering, ~6MB/file with base64 images |
| R1 Exams | PDF | 8 files (V22–H25) | Udir format, ~500KB each, includes solutions |
| Competency Goals | Markdown | 1 file (TBD) | Udir LK20 competency goals for R1. Not yet added to `data/raw/` — must be sourced from Udir before content pipeline runs. |

### Pipeline Steps

1. **HTML textbook**: Strip base64 images → send cleaned HTML to text LLM → reconstruct LaTeX from MathJax CHTML spans → output Markdown + LaTeX with metadata tags
2. **PDF exams**: Send to multimodal LLM as image input → output Markdown + LaTeX
3. **Both**: Chunk by content type → add metadata → generate embeddings → insert into Supabase pgvector

### Chunking Strategy

Content is categorized into six types, each chunk tagged with metadata:

| Content Type | Description | Source |
|--------------|-------------|--------|
| `theory` | Explanatory text, conceptual overviews | Textbook |
| `rule` | Formal definitions, theorems, formulas | Textbook |
| `example` | Worked examples with step-by-step solutions | Textbook |
| `exercise` | Practice problems (without solutions) | Textbook |
| `exam_question` | Past exam questions with metadata | Exams |
| `solution` | Solutions to exercises and exam questions | Both |

### Prerequisite

The content pipeline must be completed before the application can function. The `content_chunks` table must be populated with embedded R1 content.

---

## RAG Architecture

```
User query
  → Embedding (via LLM API)
  → Parallel search:
      ├── pgvector cosine similarity search
      └── PostgreSQL full-text search (tsvector/tsquery)
  → Combine results
  → Re-rank (reciprocal rank fusion or simple score normalization)
  → Select top-K chunks (K=5–10, tunable)
  → Construct prompt:
      ├── System prompt (role, LaTeX rules, grounding instructions)
      ├── Retrieved chunks with metadata
      └── Conversation history (last N messages)
  → LLM generates response
  → Response includes inline source references
```

### System Prompt Requirements

The LLM system prompt must include:

1. Role definition: "You are a math tutor for Norwegian R1 students"
2. Language: Respond in Norwegian
3. Grounding: Only answer based on provided context. If the context doesn't cover the question, say so explicitly
4. LaTeX: Use standard `$...$` (inline) and `$$...$$` (display). No custom rendering
5. Sources: Reference which section/chapter your answer draws from
6. Pedagogy: Explain step-by-step, meet the student at their level
7. Reasoning effort: `medium` (fixed for MVP)

### Hybrid Search Implementation

**Vector search** (Supabase pgvector):
```sql
SELECT id, content, metadata, 1 - (embedding <=> query_embedding) AS similarity
FROM content_chunks
WHERE subject = 'R1'
ORDER BY embedding <=> query_embedding
LIMIT 20;
```

**Full-text search** (Supabase):
```sql
SELECT id, content, metadata, ts_rank(fts, plainto_tsquery('norwegian', query)) AS rank
FROM content_chunks
WHERE subject = 'R1' AND fts @@ plainto_tsquery('norwegian', query)
ORDER BY rank DESC
LIMIT 20;
```

Results are merged, deduplicated, and re-ranked to produce the final top-K chunks.

---

## Chat Interface UX

### Layout

- **Desktop**: Centered chat column (max-width ~768px), sidebar with conversation list
- **Mobile**: Full-width chat, hamburger menu for conversation list
- **Input area**: Multi-line text input at bottom with send button and image upload button
- **Messages**: Alternating user/assistant bubbles with clear visual distinction

### Message Rendering

- Assistant messages rendered as Markdown with KaTeX math
- Source references displayed as clickable chips/tags below the answer (e.g., "R1 Kap 3 — Derivasjon")
- Image uploads shown as thumbnails in user messages
- Streaming indicator (animated dots or cursor) during response generation

### Conversation Management

- New conversation button (prominent)
- Conversation list sorted by most recent
- Auto-generated conversation titles based on first message
- Delete conversation with confirmation

### Empty State

- Welcome message explaining what the tool can do
- Example prompts the student can click (e.g., "Forklar den deriverte", "Hva er kjerneregelen?")

### Error States

- Network error: Retry button with message
- LLM error: Friendly message ("Beklager, noe gikk galt. Prøv igjen.")
- Rate limiting: Informative message with wait time

---

## Security & Compliance

### Authentication

- Supabase Auth with email/password (MVP)
- JWT-based session management
- Secure cookie handling via `@supabase/ssr`
- Protected API routes check for valid session

### Data Isolation

- RLS policies on all user-data tables
- Users cannot access other users' conversations, messages, or uploaded images
- Supabase Storage bucket policies restrict access to own files

### GDPR

| Requirement | Implementation |
|-------------|----------------|
| Data residency | Supabase EU hosting (Frankfurt) |
| No training on user data | Vercel AI Gateway configured to prevent training |
| Right to deletion | User can delete conversations; account deletion TBD |
| Privacy policy | Required before pilot launch (legal review needed) |
| Data processing agreement | Required with Supabase and LLM providers |
| Consent | Clear terms at signup |

### Application Security

- Input sanitization on all user inputs
- Content Security Policy headers
- Rate limiting on API routes
- No secrets in client-side code (use environment variables)
- Image upload validation (type, size, content)

---

## Risks & Mitigations

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| LLM generates mathematically incorrect answers | Medium | High | RAG grounding, system prompt constraints, manual QA sampling |
| KaTeX cannot render certain LaTeX expressions | Low | Medium | Test all R1-level math during content pipeline; fallback to raw LaTeX display |
| MathJax CHTML → LaTeX reconstruction errors | Medium | High | Manual QA of transcribed content; iterative correction |
| High LLM API costs during pilot | Low | Medium | GPT-OSS-120B is cost-effective; monitor usage; set per-user rate limits |
| Poor image analysis quality (handwriting) | Medium | Medium | Test with real student handwriting samples; tune prompts; set expectations in UX |
| Copyright concerns with textbook content | Medium | High | RAG cites/references only; Phase 2 generates original content; legal review |
| GDPR non-compliance | Low | High | EU hosting, no-training guarantees, legal review before launch |
| Supabase pgvector performance at scale | Low | Low | Pilot is only 150 users; optimize indexes; monitor query performance |

---

## Milestones & Phasing

### Phase 1 — MVP (Current Focus)

| Milestone | Description | Dependency |
|-----------|-------------|------------|
| M1: Project Setup | Next.js project, Supabase setup, CI/CD | None |
| M2: Content Pipeline | Transcribe R1 content, populate RAG database | None (parallel, external) |
| M3: Authentication | Supabase Auth integration, protected routes | M1 |
| M4: RAG Backend | Hybrid search, embedding, LLM integration | M1, M2 |
| M5: Chat Interface | Chat UI, streaming, LaTeX rendering, conversation management | M1, M3 |
| M6: Image Analysis | Image upload, Gemini 3 Flash integration | M1, M3, M5 |
| M7: Polish & Testing | Responsive design, error handling, QA | M3–M6 |
| M8: Pilot Launch | Deploy, onboard pilot school | M7 |

> **Note:** The implementation task breakdown (`docs/TASKS.md`) restructures these milestones into vertical slices (Phase 1–6) for more efficient delivery. The milestones above represent logical groupings; the TASKS phases represent the recommended build order.

### Phase 2 — Wiki + Interactivity (Future)

- AI-generated original R1 curriculum
- Wiki interface with progressive disclosure
- GeoGebra CAS integration
- Interactive graphs, animations

### Phase 3 — Scale & Commercialize (Future)

- Additional subjects
- Payment system
- Feide SSO
- Exam compatibility
- Teacher dashboard

---

## Open Questions

1. **Embedding model**: Which embedding model to use for vector search? (e.g., OpenAI `text-embedding-3-small`, or an open-source alternative)
2. **Re-ranking strategy**: Simple reciprocal rank fusion vs. a dedicated re-ranking model (e.g., Cohere Rerank)?
3. **Conversation history in context**: How many previous messages to include in the LLM context window?
4. **Rate limiting**: What per-user rate limits for the pilot? (messages/hour, images/day)
5. **Content pipeline QA**: What is the acceptance threshold for transcription accuracy before loading into RAG?
6. **Norwegian NLP**: Does Supabase full-text search have adequate Norwegian language support (stemming, stop words)?
7. **Image storage retention**: How long to retain uploaded images? GDPR implications?
8. **Monitoring**: What observability stack for monitoring LLM quality and usage in production?

---

## Acceptance Criteria (MVP)

These criteria define when the MVP is ready for pilot:

1. A student can sign up, log in, and log out with email/password
2. A student can send a text question about R1 math and receive a streaming, curriculum-grounded answer
3. Answers contain correctly rendered LaTeX mathematics (KaTeX)
4. Answers include source references indicating which chapter/section the answer draws from
5. A student can upload an image of handwritten work and receive feedback on mathematical errors
6. Chat history persists across sessions and page reloads
7. A student can create, switch between, and delete conversations
8. The interface is usable on both mobile (>=320px) and desktop
9. All user data is isolated via RLS — no cross-user data access
10. The application is deployed and accessible via a public URL
11. Response latency is within defined targets (text < 5s p95, image < 10s p95)

---

## Appendix

### Glossary

| Term | Definition |
|------|------------|
| R1 | Matematikk for realfag, first year — advanced math track in Norwegian upper secondary |
| LK20 | Læreplanverket 2020 — current Norwegian national curriculum framework |
| RAG | Retrieval-Augmented Generation — technique for grounding LLM responses in specific content |
| pgvector | PostgreSQL extension for vector similarity search |
| KaTeX | Fast math typesetting library for the web |
| RLS | Row Level Security — PostgreSQL feature for per-row access control |
| Udir | Utdanningsdirektoratet — Norwegian Directorate for Education and Training |
| MathJax CHTML | MathJax's Common HTML output format for rendering math in browsers |
| Feide | National identity federation for Norwegian education sector |

### Related Documents

- `PROSJEKTBESKRIVELSE.md` — Original project description (Norwegian)
- `data/raw/R1/curriculum/` — Source HTML textbook files (8 chapters)
- `data/raw/R1/exams/` — Source PDF exam files (8 files, V22–H25)
