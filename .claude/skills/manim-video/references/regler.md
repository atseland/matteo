# Reglene for videoene

Alle reglene for videoene står her, og bare her (ADR-030, ADR-053). En regel gjelder alle videoer: hovedvideoer,
oppgavevideoer og lærerbestillinger. Tallene står i motoren (`anim/src/campus_anim/scene.py`), og denne filen sier hva
de betyr og hvorfor. Hvordan en scene skrives, står i `SKILL.md`, og oppskriften for oppgavevideoer i
`demo-brok/oppgavevideoer.md`.

Hver regel sier hvem som bestemte: **eieren**, **Claude, godkjent av eieren**, eller **Claude** som forslag. Alle er
arbeidshypoteser, som ADR-ene. Kolonnen «Håndheves» sier hvem som passer på regelen:
- **motor:** motoren gjør det selv.
- **sjekk:** `campus-anim check` gir feil eller advarsel.
- **hånd:** agenten som lager videoen, ser etter på kontaktarket.
- **app:** spilleren i appen.

## Tempo og tekst (V)

Grunnlaget er `research/k6-tempo.md` (tempoet) og `research/k4-video.md` (R12 og R14). Bestemt 2026-11-26 (ADR-052).

| | Regel | Håndheves | Hvem |
|---|---|---|---|
| V1 | **Manus skrives som tale.** `tekst` i briefen er det en forteller ville sagt: du-form, muntlig og presist. Den vises som tekst nå og blir fortellerstemme når tale kommer, uten omskriving | hånd | Eieren (T1) |
| V2 | **Høyst 8 ord per tekstbit, helst 6 til 8.** Hvert ledd i en formel teller som ett ord, og tegnsetting som står alene (punktum etter en formel) teller ikke. Én bit per ting som skjer i bildet. Trengs flere ord, blir det flere biter, ikke lengre biter. Unntak: briefen kan heve grensen med `maks_ord_per_bit` når manuset er skrevet som hele setninger (ADR-067, i dag de to teorivideoene) | sjekk (`lang_tekstbit`) | Eieren (T3, unntaket 2026-11-27) |
| V3 | **Tekstklokka:** en tekstbit står minst ord / 2,5 + 1 s, og minst 2 s. 2,5 ord/s er planleggingsklokka for tale. Det faste sekundet er for innfadingen og for at blikket skal flytte seg fra bildet til teksten | motor (`reading_time`) | Eieren (2,5 ord/s, T1). Tillegget og minstetiden: Claude |
| V4 | **Animasjonen går mens teksten står.** Ingen ventetid før animasjonen og ingen fast pause etter beatet. Neste tekstbit venter til den forrige har stått klokka ut. Videoen blir så lang som det lengste av teksten og animasjonen | motor | Eieren (T3) |
| V5 | **Teksten følger bildet.** Biten skifter når bildet endrer seg, og det den peker på, har samme palettfarge i teksten og i bildet (G7, G16). Teksten sier ikke resultatet før bildet viser det. Bildet teksten omtaler, står mens den vises, så eleven aldri leser over en tom scene | hånd. Sjekk for tom scene (`lesing_tom_scene`) og manglende palettfarge i bildet (`tekstfarge_mangler_i_bildet`) | Claude, godkjent av eieren (A13). Tom scene: Claude etter review 2026-11-24 (ADR-025) |
| V6 | **Det viktigste får stå.** Svaret, øyeblikket der noe tipper og resultatet av et bevis står 3 til 5 s fra det kommer til neste endring (`self.hold` når klokka ikke gir nok). Fagord som brukes senere, står minst 4 s ved det de beskriver. Regnesteg blir stående på hver sin linje | hånd | Claude etter review 2026-11-24 (ADR-025) |
| V7 | **Teksten står i appen, ikke i videoen** (`tekst_i_video: false`). Appen viser den med tidene fra rapporten. Videoer som vises uten appen, kan brenne den inn | motor | Eieren (ADR-028) |
| V8 | **Når tale kommer, blir lydklippet klokka.** Hver tekstbit får sitt klipp, og biten står minst like lenge som klippet varer. Den valgte stemmen måles én gang, og V3 justeres etter den. **Tidene appen bruker (undertekster, kapitler, klippgrenser) kommer fra `render` (`out/rapport.json`), ikke fra `check`**: `check` er -ql (15 bilder/s) og `render` er -qh (60 bilder/s), og Manim runder venting ulikt. Klippet får plass i den ferdige renderen (+ ett bilde ved 60/s). Bygget, se «Tale» under | bygget (gangemetoden) | Eieren (T2, T4) |

Merk delen av tekstbiten som peker på noe synlig med `$\textcolor{FOCUS}{3}$` eller
`$\textcolor{PRIMARY}{\text{de fargede bitene}}$`. Bruk rollen til delen i bildet, fra `palett/palett.json`.
Motoren oversetter rollen for både appen og innbrent tekst. Sjekken ser etter palettfargen i synlige objekter
mens tekstbiten står. Se på kontaktarket for å kontrollere hva fargen peker på og når det vises. (Syntaks og
sjekk: sporet som forslag.)

**Hva dette betyr i tall:** en bit på 7 ord står 3,8 s. En oppgavevideo med to delmål og tre til fire biter per delmål
blir 25 til 30 s (4a gikk fra 34,4 til 25,0 s).

**Sikkerhetsnettet:** pause ved hvert delmål i spilleren (A7) er tenkt å fange de svakeste leserne, siden klokka er
satt etter tale og ikke etter de tregeste leserne. A7 er ikke bygget ennå. Til da kan eleven pause og hoppe til
kapitler selv (ADR-029).

## Lengde og deling (L)

| | Regel | Håndheves | Hvem |
|---|---|---|---|
| L1 | **Kort.** En hovedvideo er under 3 min. Del heller opp (G14) | sjekk (`for_lang` mot `maks_varighet_s`) | Claude, 2026-11-22 |
| L2 | **Oppgavevideoer modellerer tankegangen i delmål.** Ett beat per delmål, høyst tre, og hvert steg sier hvorfor. Taket er 45 s med flere delmål og 30 s med ett | sjekk (`for_lang`) | Eieren (ADR-018) |
| L3 | **Kapitler:** hvert beat har `kapittel`, 2 til 5 ord, som ikke røper svaret. Spilleren viser dem som merker på tidslinjen | app | Eieren (ADR-029) |
| L4 | **Siste delmål er et eget beat**, så «Se hvordan vi tenker» kan stoppe før det og la eleven gjøre siste steg selv. Teksten før det siste delmålet røper ikke svaret | app (test i `src/data`) | Eieren (ADR-020) |
| L5 | **Pause per delmål** (A7): spilleren stopper ved slutten av hvert kapittel, og eleven går videre med ett klikk | app, ikke bygget | Claude, godkjent av eieren (A7) |

## Pedagogikk (G)

Sammenstilt fra forskning 2026-11-22 (Claude, på oppdrag fra eieren, som lot Claude bestemme reglene). Det meste av
forskningen er gjort på studenter i korte laboratorieforsøk. Overføringen til norsk skole er ikke testet. Tallene er
effektstørrelser (d eller g): 0,2 er lite, 0,5 middels, 0,8 stort. «Slutning» betyr Claudes overføring, ikke kildens.
G16 er eierens.

| | Regel | Hvordan i en scene | Støtte |
|---|---|---|---|
| G1 | Ett steg per beat | Ett `with self.beat()` per idé. Tekstklokka gir hver bit sin tid (V3) | Segmentering d=0,67 (Mayer 2021); Rey m.fl. 2019 (metaanalyse) |
| G2 | Ingen pynt | Bare objekter som forklarer. Ingen dekor, ingen morsomme fakta | Koherens d=0,86 (Mayer 2021) |
| G3 | Ord ved det de beskriver | Korte etiketter (`MathTex`/`Tex` med `next_to`) ved objektet. Underteksten forteller, etiketten peker | Romlig nærhet d=0,82; Moreno & Mayer 1999 |
| G4 | Gjennomregnede eksempler, ett regnesteg per animasjon | `self.steg(...)` per steg. Si hvilken regel som brukes (i tekst eller etikett) | Barbieri m.fl. 2023: g=0,48 i matte (metaanalyse) |
| G5 | Konkret, så bilde, så symbol | Start med et eksempel med tall eller en figur. Definisjonen kommer sist | Concreteness fading, Fyfe m.fl. 2014 (oversikt); Sanderson (3Blue1Brown) |
| G6 | Høyst to representasjoner samtidig, og vis koblingen | Samme farge for samme størrelse i graf, formel og tekst. Egen animasjon som peker på koblingen | Rau & Matthews 2017; Berthold & Renkl 2009 |
| G7 | Uthev én ting om gangen | Én `FOCUS`-markering eller `Indicate` per animasjon | Signalering d=0,4–0,7 (flere metaanalyser) |
| G8 | Animer bare det som endrer seg | Resten står stille. Bevegelse er for prosesser (grense, vekst, omforming) | Höffler & Leutner 2007 d=0,37; Tversky m.fl. 2002 |
| G9 | Bygg figuren gradvis | `Create`/`Write` del for del, ikke alt på én gang | Guo m.fl. 2014 (engasjement); Fiorella & Mayer 2016 |
| G10 | Korrekte eksempler som hovedregel | Høyst én kjent misoppfatning per video, merket som feil (`NEGATIVE` og ✗), etter at det riktige er vist | Blandet for matte; Barbieri m.fl. 2023 |
| G11 | Åpne med et spørsmål eller en motivasjon | Første beat stiller problemet | Praktikere (SoME, Sanderson) |
| G12 | Du-form, muntlig | «Du låner …», ikke «Man låner …» (se også V1) | Personalisering d=1,0 (mest Mayers egen gruppe) |
| G13 | Farge er aldri eneste koding | Fortegn med +/−, retning med pil, kategorier med etikett | Rød-grønn-svakhet hos opptil 8 % av gutter |
| G14 | Kort | Se L1 | Guo m.fl. 2014: engasjementet faller etter ca. 6 min |
| G15 | Når tale kommer: tale og bevegelse samtidig | `tekst` blir fortellerstemme (V1, V8). Teksten i appen kan bli stående som undertekst eller kortes til stikkord, det er ikke bestemt | Redundans d=0,10, tidsnærhet d=1,31 (Mayer 2021) |
| G16 | Fargekod regnestykket: samme informasjon, samme farge; operasjonen i egen farge | Et tall eller en del har samme farge i figuren, i regnestykket og i teksten (brøk nr. 1 `PRIMARY` overalt, nr. 2 `SECONDARY`). Det du gjør med tallene (·3 over og under, :4, +2 på begge sider) er `OPERATION`, med form i tillegg (G13): liten skrift, pil eller bue. Gjelder alle regnevideoer (eieren, 2026-11-25) | Rau & Matthews 2017; Berthold & Renkl 2009; signalering d=0,4–0,7 |

### Etter alderstrinn

Tekstklokka (V3) er den samme for alle kurs. Det som skiller nivåene, er abstraksjon og stillas. Lengde for barn er
slutning: vi fant ingen studier.

| Nivå | Abstraksjon og stillas |
|---|---|
| Barnetrinn (`kurs: "5. trinn"`) | Konkret og bilde. Tallinjen som fast metafor (Siegler & Ramani 2008). Kortest |
| Ungdomstrinn | Fra bilde til symbol |
| 1P, 1P-Y, 2P, 2P-Y | Flere mellomregninger, mer stillas |
| 1T, R1, S1 | Mellomregninger der det er nytt |
| R2, S2 | Færre mellomregninger: mye stillas kan hemme sterke elever (ekspertisereversering, Kalyuga 2007) |

## Bilde, farger og matematikk

Disse reglene håndheves av sjekken og står med detaljene i `SKILL.md` («Regler som sjekken håndhever», «Farger»,
«Minste størrelser»). Her er hva de bygger på:
- **Giac regner og kontrollerer matematikken** (eieren, ADR-023). Tall fra briefens `regning`, regnesteg med
  `self.steg`.
- **Hvit bakgrunn og egen palett med roller** (eieren, ADR-026), kontrast etter WCAG. **Skriften er Inter** (eieren,
  ADR-027).
- **Ingen overlapp og ingenting utenfor bildet** (Claude).

## Tale

Bygget 2026-11-27 (eierens bestilling, T13). Koden: `anim/src/campus_anim/tale.py` (taletekst, ElevenLabs, hurtiglager) og
`reading_time()` i `scene.py`. En video får tale med `tale: true` i briefen. Uten det er videoen stum og tekstklokka
(2,5 ord/s + 1 s) gjelder som før.
- **Stemmen:** eierens klonede stemme `yIvEFEP6uY0hzsRXzABw`, modell `eleven_v4`, `language_code: "no"`, endepunktet
  `with-timestamps`. PCM pakkes i wav med `wave`, så lengden er eksakt. Formatet er `pcm_24000`: `pcm_44100` avvises
  (HTTP 403) på Creator-abonnementet.
- **Ett lydklipp per tekstbit.** Klippet er klokka: biten står minst klippets lengde pluss ett bilde, ingen fast pause
  (`reading_time(tekst, klipp_s)`). Lyden legges i mp4-en med `add_sound` samtidig som teksten tones inn. Videoen er
  minst like lang som lyden, fordi beatet venter ut siste klipp.
- **Taletekst:** `tale.taletekst()` gjør tekstbiten om til ren norsk («$\frac{3}{5}$» blir «tre femtedeler»). Den nekter
  det den ikke kan (ukjent LaTeX, nevner uten ord) i stedet for å lese galt. Da skrives taleteksten for den biten i
  briefen: `tale: {2: "tekst"}` på beatet (nøkkel er bitens nummer, 1 er første).
- **Hurtiglager:** `anim/videos/<id>/tale/`, nøkkel fra taletekst, stemme, modell, språk og format. Hvert klipp lages
  én gang. Mappen er i `.gitignore`. `uv run campus-anim tale <id>` lager klippene og skriver lengde og ord/s;
  `--bit beat:nr` lager bare én bit (test med én først).
- **Nøkkelen** `ELEVENLABS_API_KEY` leses fra miljøet eller `.env`, aldri i kode eller logg.
- **Ingen bokmerker inne i en setning.** Med biter på høyst 8 ord (V2) er grensen mellom klippene synkpunktet.
  manim-voiceover trengs ikke.
- **Animasjonen tilpasses talen** (V4): talen lages først, og beatet varer så lenge klippene varer.
- **Undertekstene står også med tale** (eieren, 2026-11-26, ADR-054), med samme tekst som leses opp. Rapportens
  `tekster` har `lyd_s` (klippets lengde) for biter med tale.
- **Målt tempo** (gangemetoden, 38 biter): 2,26 ord/s mot 2,47 på eierens testsetning, se `research/k6-tempo.md`.
- **Ikke bygget:** tale for Bjort (`TALE` i Bjortpanel.tsx er `false`, eieren) og bokmerker.

## Historikk

- **2026-11-22:** reglene G1 til G15, lesetempo per kurs (100 til 140 ord/min, satt etter den svakeste fjerdedelen
  av leserne), og «les først»: teksten ble lest ferdig før animasjonen startet (Claude, ADR-025).
- **2026-11-24:** etter en review av fem demovideoer kom bildet før teksten, korte biter med resultatet etter, og
  hold av resultater (ADR-025).
- **2026-11-26:** én tekstklokke for alle kurs, animasjon samtidig med teksten, ingen fast pause og høyst 8 ord per
  bit (V1 til V4, ADR-052). Videoene var 1,33 ord/s mot 2,80 i eierens egne. Reglene ble samlet i denne filen
  (ADR-053).

## Kilder

- Tempo og lesing: `research/k6-tempo.md`. Tale mot tekst og tekst under bildet: `research/k4-video.md`.
- Mayer 2023, oversikt med effektstørrelser: https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf
- Castro-Alonso m.fl. 2021 (metaanalyser samlet): https://pmc.ncbi.nlm.nih.gov/articles/PMC7940870
- Guo, Kim & Rubin 2014: https://doi.org/10.1145/2556325.2566239
- Tversky m.fl. 2002: https://faculty.washington.edu/aragon/classes/hcde411/w13/readings/Tversky_AnimationFacilitate_IJHCS02.pdf
- Höffler & Leutner 2007: https://www.leibniz-ipn.de/en/research/publications/instructional-animation-versus-static-pictures-a-meta-analysis
- Fyfe m.fl. 2014: https://doi.org/10.1007/s10648-014-9249-3
- Rau & Matthews 2017, ZDM (flere representasjoner i matte)
- Barbieri m.fl. 2023: https://doi.org/10.1007/s10648-023-09745-1
- Rey m.fl. 2019 (segmentering): https://doi.org/10.1007/s10648-018-9456-4
- Siegler & Ramani 2008: https://pubmed.ncbi.nlm.nih.gov/18801120/
- 3Blue1Brown FAQ (Sanderson om egne prinsipper): https://www.3blue1brown.com/faq
