# Mattelæreren

AI math tutor for Norwegian upper secondary students, grounded in the R1 curriculum (LK20).

Students ask questions in Norwegian or upload a photo of their handwritten work. The app retrieves relevant textbook and exam content with hybrid search, and a language model answers step by step with LaTeX rendered by KaTeX.

**Bring your own model.** Each student connects their own AI account, through [pi](https://pi.dev): *Sign in with ChatGPT* (Plus/Pro subscription), or an API key for Google Gemini (has a free tier), Anthropic or OpenRouter. The app owner never pays for model usage, and students choose the model they want.

## Features

- Streaming chat in Norwegian with math rendered by KaTeX
- Answers grounded in curriculum content, with source chips under each answer
- Hybrid retrieval: local vector embeddings + Norwegian full-text search, merged with Reciprocal Rank Fusion in SQL
- Image upload for feedback on handwritten work (with vision-capable models)
- Per-user AI connections and model picker; credentials encrypted at rest
- Email/password accounts with password reset
- Conversation history with automatic titles

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js UI<br/>useChat + KaTeX]
  end
  subgraph Server["Next.js server (route handlers)"]
    Chat["/api/chat"]
    Embed["Local embeddings<br/>transformers.js · multilingual-e5-small"]
    Pi["pi-ai<br/>Models + credential store"]
  end
  subgraph Postgres["Postgres + pgvector"]
    Chunks[(content_chunks<br/>vector + tsvector)]
    Creds[(ai_credentials<br/>AES-256-GCM)]
    Data[(users · conversations<br/>messages · images)]
  end
  Providers{{"OpenAI (ChatGPT) · Gemini<br/>Anthropic · OpenRouter"}}

  UI -->|question| Chat
  Chat --> Embed
  Embed -->|query vector| Chunks
  Chunks -->|top 5 via RRF| Chat
  Chat -->|prompt + context| Pi
  Pi <-->|user's own token| Creds
  Pi -->|stream| Providers
  Chat -->|UI message stream| UI
  Chat --> Data
```

A chat request:

1. The route checks the session, the per-user rate limit, and that the conversation (and any image) belongs to the user.
2. The question is embedded locally and `match_content_chunks()` runs vector and full-text search in Postgres and fuses the rankings with RRF.
3. The system prompt is built from the retrieved chunks and the last 10 messages from the database.
4. pi streams the answer from the user's chosen provider with the user's own credentials, refreshing OAuth tokens when needed.
5. Text deltas, sources and the model name are streamed to `useChat` as an AI SDK UI message stream, and the answer is saved.

## Design decisions

**Users bring their own model (pi).** [pi-ai](https://pi.dev) gives one streaming API over many providers and handles OAuth logins and token refresh. The app implements pi's `CredentialStore` on Postgres (`src/lib/ai/credential-store.ts`). Every write goes through `modify()` under a per-user, per-provider advisory lock, so two concurrent requests can't both refresh, and lose, a rotating OAuth token. Credentials are encrypted with AES-256-GCM, with the user and provider as associated data. pi's fallback to ambient credentials (environment variables, files in the home directory) is turned off, so the server's own keys can never be used for a user's request.

**Sign in with ChatGPT in a web app.** pi's login flows were built for terminals: OpenAI redirects to `http://127.0.0.1:1455`, where pi listens. `src/lib/ai/oauth-login.ts` bridges this to the browser. The settings page polls the login, opens the provider's sign-in page, and offers a field for pasting the redirect URL. When the app runs on the student's own machine, the callback completes by itself. When it runs on a server, the student pastes the URL from the address bar. Because pi's callback server binds a fixed port, a server instance handles one pending ChatGPT sign-in at a time (3-minute timeout); others get a "try again shortly" message. API-key connections have no such limit.

**Local embeddings.** Retrieval uses `multilingual-e5-small` through transformers.js (ONNX, CPU). It handles Norwegian well, needs no API key, and embeds a query in a few milliseconds after the model has loaded. The model (~150 MB) is downloaded on first use and cached in `.cache/models`.

**Hybrid search with RRF in SQL.** Math questions mix concepts ("sammensatt funksjon") with exact terms and notation ("kjerneregelen", "e^x"). Vector search covers the first and Norwegian full-text search the second. Reciprocal Rank Fusion (`1/(k + rank)`) combines the rankings without having to calibrate their scores against each other.

**Plain Postgres, authorization in code.** There is no row-level security. Every query on user data takes the user id and filters on it (`src/lib/repo/`), and integration tests check that one user can't read or delete another user's data. Images are stored in Postgres (max 10 MB), which keeps backups and access control in one place. Rate limits are fixed-window counters in Postgres, so they hold across instances and restarts.

**LaTeX discipline.** Models are told to use `$...$` and `$$...$$` only. `MarkdownRenderer` converts `\(...\)` and `\[...\]` before markdown parsing and renders with KaTeX. Raw HTML in model output is never rendered.

## Getting started

### Prerequisites

- Node.js 24+
- Docker, for example [OrbStack](https://orbstack.dev) on macOS

### Setup

```bash
git clone https://github.com/atseland/Math-RAG.git
cd Math-RAG
npm install
cp .env.example .env.local
```

Fill in the two secrets in `.env.local`:

```bash
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -base64 32   # CREDENTIALS_ENCRYPTION_KEY
```

Start Postgres and Mailpit, run the migrations, and load the demo content:

```bash
npm run setup     # docker compose up -d && db:migrate && db:seed-demo
npm run dev
```

Open http://localhost:3000, create an account, and connect an AI provider under **AI-tilkobling**. Password reset emails go to Mailpit at http://localhost:8025.

## Content

The demo seed (`scripts/db/seed-demo.ts`) contains 14 short R1 chunks written for this repository, so the app works out of the box.

The textbook chapters and exam sets used during development are not in this repository, because they are copyrighted. The pipeline expects chapters as HTML in `data/raw/R1/curriculum/R1_Kap*.html` and exams as PDF in `data/raw/R1/exams/R1_{V|H}{YY}.pdf`. Both folders are ignored by git.

### Content pipeline

The pipeline turns chapters and exams into structured chunks with an LLM through pi, using your own credentials, and then embeds them locally:

```bash
npm run pipeline:login      # sign in with pi (writes auth.json, git-ignored)
npm run pipeline            # strip HTML → structure with LLM → embed → load
npm run pipeline:validate   # sanity checks + sample search
```

Set `PIPELINE_MODEL` (default `openai/gpt-5.5`) to use another model. Exam PDFs are rendered to PNG pages and read visually, which also captures figures. Each step can be run on its own (`pipeline:strip`, `pipeline:curriculum`, `pipeline:exams`, `pipeline:load`).

## Development

```bash
npm run dev          # development server
npm run typecheck    # route types + TypeScript
npm run lint         # ESLint
npm run test         # Vitest (database tests run when DATABASE_URL is set)
npm run build        # production build
```

Tests include integration tests against Postgres: tenant isolation, credential encryption and locking, rate limiting, and retrieval quality on the demo content. CI runs them against a pgvector service container.

## Project structure

```
db/migrations/        SQL migrations (auth, app schema, hybrid search function)
scripts/db/           migration runner, demo seed, chunk loader
scripts/pipeline/     content pipeline (HTML/PDF → chunks → embeddings)
src/app/              pages and API routes (chat, conversations, images, ai, auth)
src/components/       chat, settings and auth UI
src/lib/ai/           pi integration: providers, credential store, OAuth bridge
src/lib/rag/          embeddings, hybrid search, prompt assembly
src/lib/repo/         data access, scoped per user
docs/                 testing notes; docs/archive has the original PRD and task plan
```

## License

[MIT](LICENSE)
