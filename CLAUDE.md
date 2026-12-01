# Mattelæreren — Project CLAUDE.md

## Stack

- **Framework:** Next.js 16 (App Router, React 19, Server Components by default)
- **Database:** Postgres 18 + pgvector, plain SQL via `pg` (local: `docker compose up -d`, works with OrbStack)
- **Auth:** Better Auth (email/password, sessions in Postgres)
- **LLM:** pi (`@earendil-works/pi-ai`). Users connect their own provider: Sign in with ChatGPT (OAuth), or an API key for Gemini, Anthropic or OpenRouter.
- **Embeddings:** local, transformers.js with `Xenova/multilingual-e5-small` (384 dims)
- **Streaming to the UI:** Vercel AI SDK UI message stream (`createUIMessageStream` + `useChat`). Only the UI layer, not for model calls.
- **Math rendering:** KaTeX via `react-markdown` + `katex/contrib/auto-render`

## Verification Commands

```bash
npm run typecheck     # next typegen + tsc
npm run lint          # ESLint (flat config)
npm run test          # Vitest; DB tests need Postgres running and DATABASE_URL
npm run build         # Production build
```

## File Structure

```
db/migrations/          SQL migrations, applied by scripts/db/migrate.ts
scripts/db/             migrate, seed-demo, shared chunk loader
scripts/pipeline/       content pipeline (data/raw → chunks → embeddings → Postgres)
src/app/(auth)/         login, signup, password reset
src/app/(app)/          chat and settings pages
src/app/api/            chat, conversations, images, ai (connections/login), auth
src/components/         chat, settings, auth, ui
src/lib/ai/             pi: provider registry, Postgres CredentialStore, OAuth bridge, crypto
src/lib/rag/            embedding, hybrid search, prompt assembly
src/lib/repo/           data access, always scoped by user id
src/test/               test setup and DB helpers
```

## Key Rules

- **Server Components by default.** Only use `'use client'` when needed (interactivity, hooks, browser APIs).
- **No secrets in client code.** LLM calls go through API routes only.
- **Never use ambient credentials for users.** `createUserModels()` disables pi's environment lookup; a request must only use the user's stored credential.
- **Authorization in code.** There is no RLS. Every query on user data filters on the session user id (see `src/lib/repo/`). Add a DB test when adding a new user-data query.
- **LaTeX discipline.** The LLM produces standard LaTeX only (`$...$`, `$$...$$`). KaTeX renders. No custom math rendering.
- **Norwegian UI.** User-facing text in Norwegian; code, docs and comments in English.
- **Content pipeline is separate.** `data/raw/` holds copyrighted source files for local processing and is git-ignored. Do NOT read large HTML/PDF files from it during normal development.
- **Schema changes** go in a new numbered file in `db/migrations/`. Never edit an applied migration.

## Environment Variables

See `.env.example`: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CREDENTIALS_ENCRYPTION_KEY`, `SMTP_URL`, `MAIL_FROM`.

## Commits

Format: `type(scope): short description` (e.g. `feat(chat): ...`, `fix(auth): ...`).
