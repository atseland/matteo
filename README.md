# Matteo

**A teacher agent for Norwegian upper secondary mathematics (R1).** Matteo helps a student who sits alone at home after school: it explains the concepts in the curriculum, helps with the task they are stuck on without solving it for them, and reads photos of handwritten work sent from the phone into the same chat as the laptop.

*Matteo er en digital mattelærer for R1. Appen og læreren snakker norsk; koden er på engelsk.*

**Live:** <https://matteo.lektorseland.no> (no account needed: choose «Prøv uten konto» to open example conversations and ask your own questions)

| Laptop | Phone: a photo of handwritten work |
|---|---|
| ![Matteo explains a limit with a graph of a function with a hole](docs/images/chat-desktop.png) | ![Matteo finds the missing term in a product-rule derivation from a photo](docs/images/photo-mobile.png) |

This is a concept project. It shows how retrieval (RAG), a knowledge graph and an ontology of the curriculum can make an AI tutor teach rather than answer: it grounds its explanations in the curriculum's own material, knows what a concept builds on and which mistakes students typically make, checks every calculation with a computer algebra system, and points at things on the page instead of describing them.

## What it does

- **Explains from the curriculum.** Answers are grounded in R1 content from [NDLA](https://ndla.no) (the national open learning resource), retrieved per question, with the sources shown under the answer.
- **Knows the subject's structure.** A hand-built knowledge graph of R1 (155 nodes: topics, concepts, methods, rules and typical misconceptions, with 293 edges such as "builds on") tells the tutor what a concept rests on, the one meaning everything else is tied back to, and which errors to check the student's work for.
- **Lets the student do the work.** It guides step by step, holds back final answers until the student has tried, and ends with one concrete thing to do next.
- **Never guesses at mathematics.** Every calculation goes through [Giac](https://www-fourier.univ-grenoble-alpes.fr/~parisse/giac.html), running as WebAssembly on the server. Checking NDLA's own worked exam solutions this way found 12 errors in 91 of them.
- **Shows and points.** It draws exact graphs in the answer (holes, asymptotes, marked points), shows NDLA videos, and highlights the formula where a student's work goes wrong. The student can tap a formula or a point on a graph to ask about exactly that.
- **Reads handwritten work.** A photo from the phone lands in the conversation open on the laptop; the tutor finds the mistake without handing over the solution.
- **Uses the student's own AI account.** Students sign in with ChatGPT or OpenRouter, or paste an API key (OpenAI, Gemini, Anthropic, OpenRouter); the owner doesn't pay for their usage. An optional demo mode lets someone try it without an AI account of their own, or without any account as a guest, capped per day.

## How it is built

```mermaid
flowchart LR
  S[Student<br/>laptop + phone] -->|question, photo, pointing| C[Chat route<br/>Next.js]
  C --> R[Retrieval<br/>vector + graph]
  R --> KG[(Postgres + pgvector<br/>knowledge graph,<br/>content units, embeddings)]
  C --> T[Tutor turn<br/>pi-ai, the student's own model]
  T --> Tools[Tools: fagstoff, begrep,<br/>ovingsoppgaver, fasit, cas,<br/>vis_graf, pek, vis_video]
  Tools --> G[Giac CAS<br/>WebAssembly]
  Tools --> KG
  T -->|streamed answer, graphs,<br/>videos, highlights| S
```

- **Knowledge in files.** The ontology lives in [`ontology/r1/`](ontology/r1) (nodes, competence goals, annotations of which content explains or trains which concept, excluded sources) and is validated by `npm run ontology:check`; `npm run kg:load` builds the database tables from it and the fetched content.
- **Retrieval** ([`src/lib/rag`](src/lib/rag)): vector search over the content with Qwen3-Embedding-8B, plus the graph. Supporting models (embeddings) run on the server's own key, so every student shares one vector space.
- **The tutor** ([`src/lib/ai`](src/lib/ai)): model calls go through [pi](https://pi.dev) (`@earendil-works/pi-ai`) with the student's stored credential, encrypted at rest, and never fall back to the server's keys. The tools are a closed list the code owns ([`src/lib/ai/tools`](src/lib/ai/tools)).
- **The page**: Next.js 16 and React 19, the AI SDK only for streaming the answer to the browser, KaTeX for math, Better Auth for accounts.
- **Figures and videos**: [`figurmotor/`](figurmotor) draws exam figures as code (Python), and [`anim/`](anim) renders explainer videos with Manim on the same Giac.

## Measured, not assumed

Each choice was made with an eval, and the results are in [`evals/`](evals):

| Question | Result |
|---|---|
| Which retrieval? ([retrieval-r1](evals/retrieval-r1.results.md), 70 questions) | Qwen3-Embedding-8B vector search with the graph: nDCG@5 0.60, a relevant unit in the top 5 for 86 % of questions. Full-text search and two rerankers made it worse. |
| Which tutor model? ([tutor-r1](evals/tutor-r1.results.md), 13 GPT configurations) | gpt-6.1-terra at medium effort: 9.7 of 10, as good as the larger models within the noise, for half the price. |
| Which Claude model? ([tutor-r1-claude](evals/tutor-r1-claude.results.md)) | Claude Sonnet 5.5 at medium effort: 9.3 of 10. |
| Is a free model good enough for a demo? ([tutor-r1-free](evals/tutor-r1-free.results.md)) | No. The one reliable free model scored 6.9 with broken Norwegian; the others hit rate limits constantly. |

The tutor eval runs 17 situations a student alone at home meets (a concept they don't get, a task they want to do themselves, a request for the whole solution, an off-topic request …) through the real tutor, and two judges from different model families (Claude Opus and GPT-6.2 Astra) score the answers blind, side by side, against the teacher's framework.

## Running it locally

Requirements: Node 26, Docker (Postgres with pgvector and Mailpit), and [mise](https://mise.jdx.dev) for pandoc.

```sh
npm ci
cp .env.example .env.local      # set BETTER_AUTH_SECRET and CREDENTIALS_ENCRYPTION_KEY (openssl rand -base64 32)
npm run setup                   # Postgres + Mailpit, migrations, Giac
mise install                    # pandoc, for converting NDLA content
npm run content:fetch && npm run content:convert   # R1 from NDLA into data/ (not in git)
npm run kg:load -- --no-embeddings                  # or with OPPER_API_KEY set, for vector search
npm run dev
```

Sign up at http://localhost:3000 and connect an AI account under Innstillinger.

**What is and isn't in the repository.** The ten national R1 exams from Utdanningsdirektoratet (spring 2022 to autumn 2026) are included as transcribed Markdown in [`data/exams/r1-lk20/content`](data/exams/r1-lk20/content), with their figures redrawn as code and the CAS checks of NDLA's worked solutions in [`checks`](data/exams/r1-lk20/checks). NDLA's curriculum content is fetched into the git-ignored rest of `data/` by `npm run content:fetch` (NDLA publishes it mostly under CC BY-SA 4.0). The teacher's lecture material used during development is not distributed. Giac (GPL-3) is downloaded by `npm run cas:fetch` and isn't part of this repository.

Before a change is done: `npm run typecheck`, `npm run lint`, `npm run test` and `npm run build` (the database tests run when Postgres is up). [`CLAUDE.md`](CLAUDE.md) has the project's rules for contributors and coding agents.

## Status

A working concept, not a product. The knowledge graph and its 1803 annotations were drafted with AI help and have not yet been approved by a teacher (`npm run kg:review` draws a sample for review), and the explanation framework the tutor follows is a draft as well.

## License

Matteo is proprietary, source-available software under the [Portfolio Evaluation License](LICENSE). The public repository is provided for inspection and limited private technical evaluation, including recruitment evaluation. Commercial reuse, redistribution, and derivative works are not permitted without written authorization, except as allowed by applicable law, GitHub's terms, or earlier valid license grants.

Previously released MIT-licensed versions retain their existing license rights. The exam texts are Utdanningsdirektoratet's, content fetched from NDLA keeps its own licenses, and Giac is GPL-3.
