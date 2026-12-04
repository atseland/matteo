# Matteo

## Målet for prosjektet

Dette prosjektet er et konseptprosjekt som har som mål å demonstrere hvordan vi kan bruke RAG, kunnskapsgrafer og ontologi til å gi en elev en digital lærer i form av en bot som kan hjelpe eleven med å forstå konseptene i mattepensumet, men også for å få hjelp med oppgavene eleven jobber med, både via spørsmål, og via bilder av utregninger på papir tatt med mobiltelefonen.

Antatt oppsett er at eleven ser på laptop og jobber fra den, og at mobilen kan brukes som et verktøy for å sende bilder til samme chat som den på laptopen. Appen vår skal også fungere utelukkende fra mobil.

Verdi for en elev som sitter alene, hjemme etter skolen er det som styrer avgjørelsene i dette prosjektet, både for agenter og utvikler.

## Tavla og chatten

- **Tavla er der matematikken er.** Matteo underviser på tavla slik en lærer gjør ved tavla: skriver hele utregninger, tegner grafer, tabeller og fortegnslinjer, markerer helt ned til ett ledd i et uttrykk, viser feil i elevens arbeid og avdekker steg for steg. Hvert faglig svar bruker tavla, og grafer står bare på tavla. Det dynamiske innholdet, laget med en teknisk motor og pedagogiske grep, er der verdien i appen ligger.
- **Chatten er samtalen rundt tavla.** Korte setninger som kommenterer det som skjer på tavla, i takt med den. Ingen matematikk som hører hjemme på tavla, og så få brikker og merker som mulig.
- **Modellen komponerer, koden regner.** Læreren bestemmer selv hva den vil vise, ut fra ferdige byggeklosser for bevegelse og visning. Koden sjekker det, regner ut alle tall eleven ser med CAS, og tegner det. Modellen skriver aldri kode, CSS eller markup.
- **Tavleverktøyene er utvidelser i pi-harnesset og eier det de lager** (sjekk, tilstand og det som tegnes). Ventetiden er et krav: det første steget på tavla skal komme etter noen få sekunder, så ikke legg inn modellrunder eleven må vente på.
- **Eleven kan peke hvor som helst på tavla.** Vi følger pekeren og finner hva som er der (ledd, linje, punkt, celle). Serveren slår det opp igjen i elevens egen lagrede tavle. Tastatur og skjermleser får en likeverdig måte å peke på.
- **Ledd har roller, ikke farger.** Koden velger fargen ut fra rollen, og chatten bruker samme farge når den snakker om leddet.
- **Koden setter og plasserer.** Modellen skriver uttrykk i CAS-syntaks med roller, og koden setter dem, gir hvert ledd en id og plasserer innholdet (to kolonner på laptop, én på mobil). Lærerens egne regnesteg sjekkes alltid med CAS; et steg CAS sier er feil, vises ikke, og et steg CAS ikke kan avgjøre, vises uten ✓. Feil markeres med fokusfarge, ring, luke og pil.
- **Eleven svarer på en luke fra chatfeltet.** Luka på tavla er en boks som fylles mens eleven skriver, og chatfeltet har en brikke for luka. Eleven kan skrive det som mangler, hele høyresiden eller hele likningen; koden prøver lesingene og avgjør med CAS.
- **Bilde av elevens ark:** avlesningen står på tavla, og eleven godkjenner den før Matteo forklarer (som Bjort, campus ADR-068). Eleven kan rette eller legge til linjer, og koden sjekker på nytt. Modellen får vite om avlesningen er bekreftet.
- **Tempo:** tavla går i rolig takt av seg selv og stopper ved hvert delmål til eleven trykker «Neste» eller svarer. Redusert bevegelse fjerner bevegelsen, aldri uthevingen.
- **Matematikk ser ut som i en mattebok.** Brøker vises alltid som `\dfrac`, unntatt i eksponenter og indekser. CAS-syntaks (`x^2`, `sqrt`, `exp`, `*`) vises aldri for eleven, men eleven kan skrive det selv.
- **Ingen rødt for elevens matematikk**, verken på tavla, i luka eller ved ugyldig inndata. Bare systemfeil i chatten bruker feilfargen.
- **Modellen skriver aldri tall, koordinater eller LaTeX på tavla**; koden regner dem ut. Giac kjører bare på serveren, aldri i elevens nettleser (GPL-3).
- **Universell utforming:** målet er WCAG 2.2 AA.

## Regler

- **Code is English.** Identifiers and code comments are in English. User-facing text is Norwegian.
- **The tutor speaks with the user's own credentials.** Model calls that write to the student run server-side through pi, using the credential the user stored. Never let pi fall back to ambient credentials (env vars, files), and never put secrets in client code. The one exception is the demo tutor (`src/lib/ai/demo.ts`, `TUTOR_DEMO=1`): a student with no account connected gets gpt-6.1-terra through Opper on the server's key, capped per student per day. It sees only the Opper key, never other ambient keys.
- **Local testing goes through the developer's own subscription logins.** Tests against a real student-facing model, in scripts and in the app's UI, use the ChatGPT login from the Codex CLI on this machine (`~/.codex/auth.json`), never the demo tutor or other keys. Run the dev server with `DEV_CODEX_LOGIN=1` and connect a test user with `npm run dev:codex -- <email>`; only the access token is stored, never printed. Evals may also run Claude models through the developer's Claude Code login via the Agent SDK (`scripts/eval/claude-agent.ts`, dev only). Delete test users afterwards.
- **Supporting models use the server's Opper key.** Models that never talk to the student (embeddings, reranking, decision and classification models) run on the server's own Opper key, so everyone shares one vector space and one behaviour. Send them only the text the task needs, never user identity or account data.
- **Authorization lives in code; there is no RLS.** Every query on user data filters on the session user id. When you add a user-data query, add a DB test that proves another user can't reach the data.
- **The AI SDK is for UI streaming only** (`createUIMessageStream` + `useChat`). Don't use it for model calls.
- **LaTeX discipline.** In the chat, the LLM outputs standard LaTeX only (`$...$`, `$$...$$`), and KaTeX renders it. On the board, the LLM writes expressions in CAS syntax with roles, and code typesets them as LaTeX (addressable terms, role colours) and checks them with the CAS; the model's own LaTeX on the board is only a fallback without addressing. KaTeX renders everything shown, with one shared configuration (`src/lib/math/katex.ts`). The one exception is MathLive as the chat input's optional maths editor: it renders only inside the editor, and what is sent is shown with KaTeX.
- **Check mathematics with the CAS, not by hand.** `npm run cas -- "solve(x^2-5x+6=0,x)" "diff(ln(x)^2,x)"` runs Giac with exact results and a fresh state per expression (`--json` for machine-readable output). Use it when writing or checking tasks, solutions, figure formulas and transcriptions. Giac syntax: `solve`, `fsolve`, `diff(f,x,2)`, `limit(f,x,a)`, `int(f,x,a,b)`, `factor` (polynomials; `ifactor` for integers), `normal`, `subst(f,x=2)`, `dot`, `norm`, `evalf(expr,6)`; lists in `[ ]`, `inf` for infinity, `*` always explicit (`2*e^x`). Server code uses `casEval` from `src/lib/cas/giac.ts`. Giac is GPL-3 and not in git: `npm run cas:fetch`.
- **The knowledge graph lives in files.** `ontology/<subject>/*.yaml` (concepts, goals, annotations, excluded sources) and the local content in `data/` are the source of truth; `npm run kg:load` rebuilds the database tables from them. Change the YAML, never the tables, and run `npm run ontology:check` after. Annotations the teacher hasn't approved (no fingerprint) are drafts: `npm run kg:review` draws a sample, `npm run ontology:check -- --stamp <ids>` approves. Retrieval settings are chosen with `npm run kg:eval` (evals/retrieval-r1.yaml); run it before changing a model or weight. Give scripts that call Opper the key for that process only: `OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run kg:load`.
- **Read Next.js's own docs before writing Next.js code.** This Next.js (16) differs from what models were trained on, in APIs, conventions and file layout. The guides for the installed version are in `node_modules/next/dist/docs/`; follow them and heed deprecation notices.
- **Never edit an applied migration.** Schema changes go in a new numbered file in `db/migrations/`.

## Før en oppgave er ferdig

Run `npm run typecheck`, `npm run lint`, `npm run test` and `npm run build`. The DB tests are skipped silently unless Postgres is running (`docker compose up -d`) and `DATABASE_URL` is set, so start it first.

Before pushing to `main` (which deploys): run a smoke test with a real model through the Codex login, on laptop width and at 390 px, and run the tests with CI-like timeouts locally. Production is not the test environment.

## Arbeidsmåte for orkestrator og agenter

Fra review av agentenes arbeid 2026-12-04. `.claude/hooks/agent-guard.sh` håndhever disk, antall worktrees, `pkill` og globale installasjoner.

- **Retningssjekk før parallell bygging.** Før UI-, tavle- eller pedagogikkarbeid som tar mer enn én agent: vis én skisse eller ett skjermbilde av én flyt, sammenlign med referansen (designfilene, Bjort/campus), og vent på ja. Tavla v1 og første runde av designet ble bygget, rullet ut og så bygget på nytt fordi dette manglet.
- **Maks to review-runder per gren.** Deretter fletting og integrert røyktest. Kommer det nye funn i samme område i runde tre: forenkle designet så feilklassen ikke kan oppstå, i stedet for å lappe hvert tilfelle.
- **Rydd i samme steg som flettingen.** Fjern worktreen og slett grenen når den er flettet inn (se global CLAUDE.md). Si fra med en gang ved diskfeil (`write error`, `ENOSPC`), ikke jobb rundt dem.
- **Push samme dag.** Ikke la `main` ligge mange commits foran `origin/main`; røyktesten over er porten, ikke en grunn til å vente.
- **All overvåking ender med en melding til brukeren**, også ved tidsavbrudd. Orkestratoren melder status uten å bli spurt, ved hver merge og minst hver halvtime.
- **Forklar med et konkret eksempel.** Forslag og svakheter forklares med ett eksempel fra appen, ikke med sjargong.
- **Hold deg innenfor oppdraget.** Ikke installer globalt, ikke commit i andre repoer og ikke endre ting utenfor repoet uten å spørre.
- **Modellroller:** bruk subagenter og vær token-effektiv. Sonnet utfører, Haiku leser, GPT-6.2 sol (Codex) reviewer. Én tråd per tema (hosting, design, tavla); overlevering går via `~/ATSeland/Math-RAG-notater/`.
- **Demo-stadiet:** dette er et portefølje- og konseptprosjekt. Ikke foreslå produksjonsherding (grenbeskyttelse o.l.) som brukeren ikke har bedt om.
- **Kontekst:** les med `Read` og offset/limit, rediger med `Edit`, ikke med `python3 … s.replace`. `t3_background_wait` tar `taskIds`.

## Commits

Use `type(scope): short description`, e.g. `feat(chat): ...` or `fix(auth): ...`.
