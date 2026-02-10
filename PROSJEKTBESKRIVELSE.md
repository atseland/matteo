# Mattelæreren — Prosjektbeskrivelse

## Sammendrag

**Mattelæreren** er en AI-drevet læringsplattform for videregående matematikk i Norge. Elever kan chatte med pensum, få hjelp med oppgaver (inkludert bildeanalyse av håndskrevne løsninger), og navigere et interaktivt wiki-lignende pensum. Plattformen bruker RAG (Retrieval-Augmented Generation) mot et kvalitetssikret innholdsbibliotek for å gi presise, pensum-relevante svar.

Produktet er designet som en kommersiell SaaS-tjeneste rettet mot norske videregående elever og skoler.

---

## Visjon

Gi hver elev tilgang til en tålmodig, kunnskapsrik matematikklærer som alltid er tilgjengelig, alltid forankret i pensum, og som møter eleven på deres nivå.

---

## Målgruppe

- **Primær:** Elever i videregående skole som tar matematikkfagene R1, R2, 1P, 1T, 2P (LK20).
- **Sekundær:** Matematikklærere som ønsker et supplement til undervisningen.
- **MVP-fokus:** Elever som tar R1.
- **Pilot:** Produktet skal først prøves ut på én skole med ca. 150 matematikkelever.

---

## Faglig omfang

### MVP (Fase 1)

- **R1** — Matematikk for realfag, første år.

### Fremtidige faser

- 1P, 1T, 2P, R2 — i prioritert rekkefølge basert på etterspørsel.

---

## Datakilder og innholdspipeline

### Tilgjengelige datakilder

1. **Pensum i HTML-format** — Lærebokinnhold fra Unibok (SingleFile-lagret). Matematikken er pre-rendret som **MathJax CHTML** (nestede `<span>`-elementer med CSS-klasser, ingen LaTeX-kilde i HTML-en). Inline variabler bruker `<em class=italic>`. Innholdet har rik semantisk struktur via CSS-klasser: `box var-b` (definisjoner/regler), `example var-a` (eksempler), `assignment var-a/b/c` (oppgaver), `chapter`/`sub-2`/`sub-3` (kapittelstruktur). Base64-bilder (grafer, figurer, CAS-screenshots) er embedded — typisk ~60 bilder per kapittel, ~6 MB per fil.
2. **Tidligere eksamener i PDF** — Eksamenssett med oppgaver og løsningsforslag (Udir-format). Kompakte filer (~500 KB), velstrukturert med tydelig oppgavenummerering. Inneholder formler, vektorfunksjoner, og Python-kode.
3. **Kompetansemål i Markdown** — Udirs kompetansemål for hvert fag.

### Transkriberingspipeline

- Alle kilder skal transkriberes til **høykvalitets Markdown med LaTeX-matematikk**.
- LaTeX-syntaks skal følge standard konvensjoner: inline `$...$` og display `$$...$$`. Ingen custom syntaks.
- **Transkribering og RAG-oppsett gjøres lokalt** med Claude Code og forhåndskonfigurerte agenter — dette er IKKE en del av selve applikasjonen. Applikasjonen konsumerer den ferdige RAG-databasen.
- Ulik strategi per kildetype:

#### HTML-pensum: Direkte HTML → tekst-LLM

HTML-en sendes direkte til en tekst-LLM etter stripping av base64-bilder. Selv om matematikken er pre-rendret MathJax CHTML (uten LaTeX-kilde), er span-strukturen lesbar for en LLM — CSS-klasser som `MJXc-TeX-sans-I` og innhold som `f`, `(`, `x`, `)`, `=`, `e^x` gir nok informasjon til å rekonstruere korrekt LaTeX. Den semantiske HTML-strukturen (CSS-klasser for definisjoner, eksempler, oppgaver) bevares og brukes til metadata-tagging for chunking.

Prosess:

1. Strip alle `<img src="data:...">` tags fra HTML
2. Lagre base64-bilder separat med kontekst-ID (seksjon, side, figurnummer)
3. Send renset HTML til tekst-LLM med instruksjoner om å:
   - Rekonstruere all matematikk som standard LaTeX (`$...$` / `$$...$$`)
   - Bevare dokumentstruktur (overskrifter, definisjoner, eksempler, oppgaver)
   - Tagge innholdstype basert på CSS-klasser (`box var-b` → definisjon, `example var-a` → eksempel, `assignment` → oppgave)
   - Markere hvor bilder hørte hjemme med referanse-ID
4. Kvalitetssikre output manuelt (stikkprøver på matematisk korrekthet)

#### PDF-eksamener: Multimodal LLM-transkribering

PDF-er sendes til **multimodal LLM** som bilde-input. PDF-formatet er kompakt (~500 KB) og velstrukturert, godt egnet for direkte visuell transkribering til Markdown + LaTeX.

### RAG-database

#### Chunking-strategi

Innholdet skal kategoriseres og chunkes etter **innholdstype**:

- **Teori** — Forklarende tekst og konseptuelle gjennomganger.
- **Regler/definisjoner** — Formelle matematiske definisjoner, setninger og formler.
- **Eksempler** — Gjennomregnede eksempler med steg-for-steg løsninger.
- **Oppgaver** — Øvingsoppgaver (uten løsning).
- **Eksamensoppgaver** — Oppgaver fra tidligere eksamener, med metadata om år, del (1/2), og om hjelpemidler er tillatt.
- **Løsningsforslag** — Løsninger til oppgaver og eksamensoppgaver.

Hver chunk skal ha metadata som kobler den til fag, kapittel/tema, kompetansemål, og innholdstype.

#### Søkestrategi

- **Hybrid search**: Kombinasjon av vektorsøk (semantisk) og nøkkelordssøk (BM25/full-text).
- Vektorsøk via pgvector i Supabase.
- Nøkkelordssøk via Supabase full-text search.
- Resultater fra begge søk kombineres og re-rankes.

---

## AI-generert pensum (Fase 2)

RAG-databasen skal i en senere fase brukes som **inspirasjonskilde** for å generere et helt nytt, originalt pensum. Viktige prinsipper:

- Innholdet skal være **originalt** — ikke plagiat av kildene i databasen.
- Innholdet skal være **optimalisert for RAG** — god struktur, tydelige chunk-grenser, rik metadata.
- Innholdet skal være optimalisert for **digital formidling av matematikk** — interaktivitet, progressive disclosure, visuell klarhet.
- Kvalitetssikring av matematisk korrekthet og pedagogisk kvalitet er kritisk og krever menneskelig validering.

---

## Teknisk arkitektur

### Stack

- **Frontend:** Next.js (React) med App Router
- **Backend/database:** Supabase (PostgreSQL + pgvector + Auth + Storage) — EU-hosting (Frankfurt) for GDPR
- **LLM Gateway:** Vercel AI Gateway — abstraherer modell og provider, sikrer at ingen API-forespørsler brukes til trening, muliggjør bytte av modell uten kodeendringer.
  - **Chat/RAG-modell:** OpenAI GPT-OSS-120B — open-weight MoE-modell (117B params, 5.1B aktive), Apache 2.0-lisens. Nær paritet med o4-mini på reasoning-benchmarks, spesielt sterk på STEM og matematikk (overgår o4-mini på AIME 2024/2025). Svært kostnadseffektiv grunnet lavt antall aktive parametere. Støtter konfigurerbar reasoning effort (low/medium/high). Text-only modell.
  - **Bildeanalyse-modell:** Google Gemini 3 Flash — brukes for analyse av håndskrevne elevbesvarelser (bildeoppgaver). Multimodal modell som håndterer bilde-input. GPT-OSS-120B er text-only og kan ikke brukes til dette.
  - **Modellstrategi:** Start med disse modellene, men arkitekturen via Vercel AI Gateway tillater bytte av modell og provider uten kodeendringer. Valg kan justeres basert på kvalitet, kostnad og tilgjengelighet over tid.
- **Autentisering:** Supabase Auth med e-post/passord i MVP. Feide-integrasjon vurderes i en fremtidig fase.
- **Hosting:** Vercel

### LaTeX-rendering

- **KaTeX** via `remark-math` + `rehype-katex` i markdown-pipelinen, og/eller `react-katex` for dynamisk innhold.
- **Kritisk regel:** LLM-en skal **kun** produsere standard LaTeX-syntaks. All rendering håndteres av KaTeX-biblioteket. LLM-en skal aldri generere custom rendering-logikk, CSS for matematikk, eller egne LaTeX-parsere. Systemprompt skal eksplisitt instruere om dette.

### GeoGebra-integrasjon

To bruksområder:

1. **Pen visning av CAS-output i eksempler:** Custom CSS-styling som presenterer GeoGebra CAS-output på en visuelt integrert og profesjonell måte i pensum-sidene. Skal se ut som en naturlig del av innholdet, ikke som et fremmed element.

2. **Interaktiv embedded GeoGebra CAS:** Elever skal kunne bruke GeoGebra CAS direkte i oppgave-kontekst. Embeddede GeoGebra-applets via GeoGebras JavaScript API.

### Data-isolasjon og sikkerhet

- Row Level Security (RLS) i Supabase for per-elev data-isolasjon.
- Chat-historikk er privat per bruker.
- GDPR-kompatibel databehandling. Persondata lagres i EU.
- LLM-provider skal ikke trene på brukerdata (sikres via Vercel AI Gateway-konfigurasjon).

---

## Frontend — To visninger

### 1. Chat-interface (MVP — Fase 1)

En OpenAI-stil chat-interface der eleven kan:

- **Stille spørsmål om pensum** — Modellen svarer med utgangspunkt i RAG-databasen og elevens kompetansenivå. Svar inkluderer referanser/lenker til relevant pensum-side.
- **Laste opp bilde av håndskrevet arbeid** — Modellen analyserer bildet, identifiserer regnefeil, og gir tilbakemelding på matematisk føring og fremgangsmåte. Bruker multimodal LLM.
- **Få lenker til relevant pensum** — Når eleven spør om et tema, inkluderer svaret alltid lenke til riktig wiki-side med innhold.

Hver elev har sin egen chat-historikk. Historikken er persistent og tilgjengelig mellom økter.

**Fremtidig funksjonalitet:** Eksport av chat-historikk i et format kompatibelt med sikre nettlesere for eksamen (Udirs digitale eksamensløsning). Dette er en langsiktig ambisjon som krever dialog med Udir/IKT-senteret.

### 2. Wiki-interface (Fase 2)

Tradisjonell pensum-visning med interaktivitet. Designprinsipper:

- **Progressive disclosure:** Eleven starter med en minimal, kollapset visning som kun viser **regler, eksempler og oppgaver**. Bevis, tekstlige forklaringer og bakgrunnsinformasjon er tilgjengelig via klikk/expand.
- **Interaktive elementer:**
  - Grafer med glidere for å utforske konsepter (f.eks. definisjonen av den deriverte, grenseverdier).
  - Embedded GeoGebra CAS-applets for oppgaveløsning.
  - Pen visning av CAS-output i eksempler.
- **Animasjoner:** Steg-for-steg gjennomgang av eksempler via Manim (Mathematical Animation Engine) eller et web-native alternativ som Motion Canvas / MathBox.js. Valg av teknologi bør evalueres — Manim rendrer til video (ikke interaktivt), mens web-native alternativer gir interaktivitet direkte i nettleseren.
- **Navigasjon:** Strukturert etter fag → kapittel → tema, med kobling til kompetansemål.

---

## MVP-definisjon (Fase 1) — R1 Proof of Concept

### Inkludert i MVP

1. Content pipeline: Transkribering av R1-pensum og eksamener til markdown, lasting inn i RAG-database.
2. Chat-interface med RAG-drevet svar for R1-pensum.
3. Bildeopplasting for analyse av håndskrevne løsninger.
4. KaTeX-rendering av matematikk i chat.
5. Supabase Auth med e-post/passord.
6. Per-elev chat-historikk.
7. Responsivt design (mobil + desktop).

### Ikke inkludert i MVP

- Wiki-interface og generert pensum (Fase 2).
- Manim/animasjoner (Fase 2).
- Interaktive grafer med glidere (Fase 2).
- GeoGebra CAS-integrasjon (Fase 2, men arkitekturen skal tilrettelegge for det).
- Betalingsløsning (Fase 3).
- Feide-autentisering (Fase 3).
- Eksamen-modus / eksportfunksjonalitet (Fase 3).
- Andre fag enn R1 (Fase 3).

### Suksesskriterier for MVP

- En elev kan stille et R1-relatert spørsmål og få et korrekt, pensum-forankret svar med LaTeX-formatert matematikk.
- En elev kan laste opp bilde av en håndskrevet løsning og få relevant tilbakemelding.
- Svar inkluderer referanse til hvilken del av pensum svaret er basert på.
- Chat-historikk er persistent mellom økter.
- Systemet er tilgjengelig via nettleser på mobil og desktop.

---

## Faseplan

### Fase 1 — MVP: R1 Chat (nåværende fokus)

- Content pipeline (transkribering + RAG-oppsett)
- Chat-interface med RAG
- Bildeanalyse av håndskrevne løsninger
- Auth og per-elev data
- Deployment

### Fase 2 — Wiki + Interaktivitet

- AI-generert originalt pensum for R1
- Wiki-visning med progressive disclosure
- GeoGebra CAS-integrasjon (visning + interaktiv)
- Interaktive grafer og glidere
- Animasjoner (Manim eller web-native alternativ)

### Fase 3 — Skalering og kommersialisering

- Flere fag (1P, 1T, 2P, R2)
- Betalingsløsning (abonnement)
- Feide-integrasjon
- Eksamen-kompatibilitet
- Admin-dashboard for lærere

---

## Begrensninger og risikoer

- **Utviklingsbudsjett:** ~1000 NOK/mnd for LLM API-kall i tillegg til Claude Pro-abonnement. Dette dekker utvikling og testing. Produksjonsbudsjett for ferdig produkt er separat og ikke en begrensning på dette stadiet.
- **Matematisk korrekthet:** LLM-er kan generere matematiske feil. RAG reduserer risikoen ved å forankre svar i verifisert innhold, men hallusinering er fortsatt en risiko. Systemprompt må instruere modellen om å kun svare basert på tilgjengelig kontekst.
- **Copyright:** Det originale pensumet vi transkriberer er opphavsrettslig beskyttet. RAG-databasen brukes som inspirasjon — det genererte innholdet i Fase 2 skal være originalt. I MVP (chat) siterer vi og refererer til pensum, noe som faller under normal pedagogisk bruk.
- **GDPR:** Elevdata (chat-historikk, bilder av håndskrevne løsninger) er personopplysninger. Krever databehandleravtale, personvernerklæring, og sikker håndtering. Supabase EU-hosting og Vercel AI Gateway (ingen trening) adresserer hoveddelen av dette, men juridisk gjennomgang er nødvendig før lansering.
- **KaTeX-begrensninger:** KaTeX støtter ikke alt av LaTeX. For R1-nivå (derivasjon, integrasjon, trigonometri, algebra) er dekningen tilstrekkelig. Edge cases må identifiseres under utvikling.

---

## Tekniske noter for implementering

### LaTeX i chat — kritisk implementasjonsdetalj

LLM-ens systemprompt skal inneholde eksplisitte instruksjoner om:

1. Bruk standard LaTeX-syntaks med `$...$` for inline og `$$...$$` for display math.
2. Ikke generer HTML, CSS eller JavaScript for matematisk rendering.
3. Ikke lag custom parsing-logikk eller escape-sekvenser.
4. Stol på at frontend håndterer rendering via KaTeX.

Frontend-pipelinen for chat-meldinger:

```
LLM output (markdown + LaTeX) → remark-math (parser) → rehype-katex (renderer) → React component
```

### Content pipeline — oppsummert flyt (lokal, utenfor app)

```
HTML-pensum: Strip base64-bilder → Lagre bilder med kontekst-ID → Send renset HTML til tekst-LLM → Markdown + LaTeX med metadata-tags → Kvalitetssikring
PDF-eksamener: Send PDF til multimodal LLM → Markdown + LaTeX → Kvalitetssikring
Begge: Markdown → Chunking med metadata → Embedding → pgvector (Supabase)
```

Content pipeline kjøres lokalt med Claude Code og agenter. Applikasjonen konsumerer kun den ferdige RAG-databasen i Supabase.

### RAG-arkitektur

```
Bruker-spørsmål → Embedding (via LLM API) → Hybrid search (pgvector + full-text) → Re-ranking → Top-K chunks → LLM med chunks som kontekst → Svar med kildereferanser
```

### GPT-OSS-120B reasoning effort

Modellen støtter tre reasoning-nivåer (low, medium, high) satt via systemprompt. Dette kan brukes strategisk:

- **Low:** Enkle faktaspørsmål, definisjoner, formler — rask respons, lav kostnad.
- **Medium:** Standard oppgavehjelp og forklaringer.
- **High:** Komplekse bevis, flerstegs oppgaver, dype forklaringer.

Reasoning-nivå kan settes dynamisk basert på klassifisering av spørsmålstype, eller som en fast konfigurasjon i MVP.
