---
name: manim-video
description: Lag pedagogiske mattevideoer i 3Blue1Brown-stil med campus-anim-motoren (ManimCE 0.22) ut fra en brief. Bruk når du skal lage, endre eller rette en forklaringsvideo til VGS-matematikk (1P, 1P-Y, 2P, 2P-Y, 1T, R1, R2, S1, S2), eller skrive en brief til en slik video.
---

# Lage en mattevideo med campus-anim

Motoren ligger i `anim/` i dette repoet. Du skriver vanlig ManimCE 0.22-kode i én scene. Motoren gir stil,
layoutsoner, undertekst fra briefen, Giac (CAS, samme som i GeoGebra) som regner og kontrollerer matematikken, og en
sjekk som renderer og viser deg hvert steg som bilde.

Kjør alle kommandoer fra `anim/`: `uv run campus-anim <kommando>`.

## Arbeidsflyt

1. **Brief.** Har du en `brief.yaml`, les den. Hvis ikke: `uv run campus-anim new <id> --kurs R1 --familie B`
   og fyll den ut (se «Brief» under). Briefen er kontrakten. Endre den ikke for å slippe unna en vanskelig scene.
2. **Regn med Giac, ikke i hodet.** Tallene videoen bygger på hører hjemme i briefens `regning` (se «Brief»).
   Prøv uttrykk med `uv run campus-anim cas "diff(x^2*ln(x),x)" --steg` (eksakt svar, forenklet, desimal, LaTeX og
   Giacs egne mellomsteg for derivasjon og integrasjon). `--video <id>` gir tilgang til navnene i briefens regning.
3. **Les ett eksempel** i `anim/examples/` før du skriver: `fullstendig-kvadrat` (familie A: likningssteg og
   figur) og `derivert-tangent` (familie B: graf, live verdi, grense). Kopier mønstre derfra, ikke fra hukommelsen.
   `anim/videos/` har tidligere produserte videoer. De har bestått sjekken, men er ikke kuratert.
4. **Skriv `scene.py`** i videomappen. Én klasse som arver `CampusScene`. Én `with self.beat("id"):` per beat i
   briefen, i samme rekkefølge.
5. **Sjekk:** `uv run campus-anim check videos/<id>`. Den validerer briefen, regner ut `regning` med Giac og
   sammenligner med `forventet`, linter koden, renderer et utkast (ca. 5 til 15 s), kontrollerer hvert `self.steg`
   og skriver feil, advarsler, Giac-oppsummering og stier til kontaktark.
6. **Se på kontaktarkene med Read-verktøyet.** Ett bilde per animasjon. Rødt er feil, oransje er advarsel.
   Trenger du å se detaljer (små tall, lesbarhet), åpne enkeltbildet `check/frames/play-NNN.png`.
   Sjekken finner overlapp og ting utenfor bildet, men ikke om videoen forklarer godt. Se etter:
   at hvert steg er lesbart, at øyet vet hvor det skal se, at ingenting viktig er for lite, og at undertekst og
   bilde forteller det samme.
7. **Rett og kjør sjekken igjen** til den sier `0 feil`. Advarsler skal du vurdere og enten rette eller begrunne.
8. **Render endelig:** `uv run campus-anim render videos/<id>` gir `videos/<id>/out/<id>.mp4` (1080p60).
9. **Rapporter:** sti til videoen, varighet, antall sjekkrunder, Giac-oppsummeringen (hvor mange steg som ble
   kontrollert) og hva du var usikker på.

Stopp og rapporter i stedet for å fortsette hvis samme feil kommer tilbake etter tre forsøk, eller hvis briefen
krever noe motoren ikke har (f.eks. 3D, som ikke er støttet ennå).

## Regler som sjekken håndhever

- Første linje: `from campus_anim import *`. Det gir hele ManimCE 0.22 pluss motorens navn.
- **Bare ManimCE 0.22.** Ikke ManimGL eller gammel Manim: ingen `manimlib`, `ShowCreation` (bruk `Create`),
  `CONFIG`, `GraphScene`, `get_graph` (bruk `axes.plot`), `FadeInFrom` (bruk `FadeIn(m, shift=...)`),
  `self.frame`.
- **LaTeX for all tekst og matte:** `MathTex` for formler, `Tex` for tekst (med `$...$` for matte inni).
  Ikke `Text` (annen skrift).
- **Norske tall:** `DecimalNumber`, aksetall og `BarChart`-etiketter blir automatisk `1 234,50`. I formler
  skriver du `nb(3.14, 2)` (gir `3{,}14`) og `nb(250000)` (gir `250\,000`). I `Tex` (tekstmodus) bruker du
  `nb_text(250000)` (gir `250 000`). Skriv aldri `3.14` i en formel.
- `%`, `&` og `#` i briefens tekster escapes automatisk. I egne `Tex`-strenger skriver du `\%`.
- **Hold undertekstsonen fri.** Nederste bånd (`CAPTION`) er reservert for briefens tekst. Teksten vises ikke i bildet som standard (`tekst_i_video: false`): appen som spiller videoen viser den fra rapporten, med samme tider. Sett `tekst_i_video: true` for videoer som vises uten en slik app.
- Ingen tekst over tekst, ingen tekst utenfor bildet. Unngå linjer gjennom tekst (advarsel).
- **Regnesteg kontrolleres av Giac.** Lag hver formel i en utregning med `self.steg(tex, giac=...)`. Giac sjekker at
  steget følger av forrige steg i samme kjede. Utfall: `ok`, `feil` (Giac fant et motbevis: rett matematikken, ikke
  sjekken), `uavklart` (advarsel: Giac kan ikke avgjøre, f.eks. ulikheter). Tall i `tex` som mangler i `giac` gir
  advarselen `cas_tall_ulik`: da viser bildet noe annet enn det Giac sjekket.
- **Tall fra briefens `regning` hentes med `self.regn("navn")`**, ikke skrives inn for hånd (advarsel).
- **Kontrast mot den hvite bakgrunnen (WCAG):** tekst minst 4,5:1 mot det som ligger bak (`lav_kontrast_tekst`),
  linjer og fylte flater minst 3:1 (`lav_kontrast_linje`, `lav_kontrast_flate`). En flate med tydelig kant i en
  rollefarge er godkjent uansett fyll. Rollefargene består alene; problemene kommer av lav opasitet, hvit tekst
  utenfor en fylt flate eller egne hex-farger. Tall inni fylte biter skrives med `color=BG` (hvitt).
- Det motoren gjør selv: alt uten farge blir `TEXT` (Manim ville tegnet hvitt), og brøkstreker og rotstreker i
  formler får en kant så de ikke forsvinner i utkastrenderen.

## Layout

Bildet er 14,22 × 8 enheter. Soner (bruk `ZONE.place(mob, align=..., buff=...)`, som skalerer ned ved behov):

| Sone | x | y | Bruk |
|---|---|---|---|
| `TITLE` | −6,86 til 6,86 | 3,15 til 3,75 | Tittelen. `self.show_title()` legger den der. |
| `STAGE` | −6,86 til 6,86 | −2,65 til 3,05 (5,7 høy) | Hele scenen mellom tittel og undertekst. |
| `LEFT_ZONE` | −6,86 til −0,15 | som STAGE | Figur eller graf. |
| `RIGHT_ZONE` | 0,15 til 6,86 | som STAGE | Regning og tall. |
| `CAPTION` | −6,56 til 6,56 | −3,75 til −2,8 | Undertekst. Ikke rør. |

Planlegg høyder ut fra at STAGE bare er 5,7 enheter høy. En graf med tabellrad under må deles på den.

`align` kan være `center`, `top`, `left`, `top_left`, `right`, `bottom`. Plasser det første objektet med en sone,
og resten relativt til det med `next_to(..., buff=...)` og `align_to`.

## Farger: bruk rollen

`PRIMARY` hovedobjekt (funksjon, figur, data) · `FOCUS` det eleven skal se på nå · `RESULT` svar og konklusjon ·
`SECONDARY` objekt nummer to · `POSITIVE` / `NEGATIVE` økning/nedgang, inntekt/kostnad (blå/rød) · `MONEY` kroner
og renter · `OPERATION` operasjonen vi gjør (·3, :4, +2 på begge sider) · `MUTED` akser og hjelpelinjer · `TEXT` vanlig tekst. Samme rolle skal ha samme farge i hele videoen.
Verdiene står i `palett/palett.json` (hvit bakgrunn). Fargene er valgt så de vanlige parene skilles også ved
fargeblindhet, men `FOCUS`/`MONEY` og `PRIMARY`/`SECONDARY` ligner mest: la dem ikke være eneste forskjell mellom to
ting. Skriv aldri egne hex-farger.

## Motorens API

- `self.show_title()`: tittel og undertittel fra briefen, så flyttes tittelen opp. Kall først.
- `with self.beat("id"):`: viser beatets `tekst` og sørger for at hver bit står tekstklokka ut (se «Tekst og tid»).
  Ikke legg inn egne lange `wait` for lesing.
- `self.clear_stage(*keep)`: fjern alt unntatt tittel, undertekst og det du sender inn, f.eks.
  `self.clear_stage(axes, graph)`. Bruk den i stedet for egne `FadeOut` ved temaskifte.
- `self.allow_overlap(mob)`: bevisst overlapp, f.eks. tall inni en søyle. Bruk sparsomt.
- `self.set_caption("...")`: bare for tekst som ikke står i briefen. Vanligvis unødvendig.
- `self.steg(tex, giac="...", kjede="hoved", ny=False, grunn=None, toleranse=0, **mathtex_kwargs)`: gir en
  `MathTex` og lar Giac kontrollere steget mot forrige steg i samme kjede. Uten `tex` lager Giac LaTeX selv.
  `giac` er samme steg i Giac-syntaks: `x^2+6*x+5=0`, `(x+3)^2=4`, `x=-1 or x=-5` (løsningsmengde),
  `((3+h)^2-4*(3+h)+5-2)/h` (uttrykk; bruk `h` for Δx), `limit(h+2,h,0)=2` (lukket utsagn, sjekkes alene).
  Bruk `kjede="..."` for parallelle utregninger og `ny=True` for å starte på nytt. Bevisste brudd (kvadrering,
  innsetting av en verdi, avrunding) får `grunn="..."` og vises som unntak i rapporten. `toleranse=0.5` for
  avrundede kronebeløp.
- `self.regn("navn")`: tall (`float`) eller liste (`list[float]`) fra briefens `regning`, regnet av Giac.
  Tall som bare står i oppgaveteksten (500 g, 492 g) kan skrives direkte i `tex` og `giac`; svar og mellomresultater
  skal komme fra Giac.
- **Live tall** (et `DecimalNumber` som endres hvert bilde) kan regnes i Python (`math.erf`, `numpy`), fordi Giac er
  for tregt per bilde. Sluttverdien skal da være lik `self.regn(...)`: animer til den, og vis den som fast tall til slutt.
- `self.cas("uttrykk")`: regn ut noe ad hoc (kan bruke navn fra `regning`). `.eksakt` er Giacs svar, `.tall` desimalt.

**Tekst og tid (reglene V1 til V8 i `references/regler.md`):** hver tekstbit står minst tekstklokka (ord / 2,5 + 1 s,
minst 2 s), og animasjonene går mens teksten står. Beatet slutter når siste bit har stått ut, uten fast pause.

- `tekst` i briefen er manus skrevet som tale (V1), som en liste med biter på høyst 8 ord (V2). Én bit per ting som
  skjer i bildet. Mønster: bit 1 sier hva som skal skje («Ta bort 5 kuler på begge sider»), så animasjonen, så bit 2
  med resultatet når det synes («Likningen blir $3x=12$»). Teksten sier ikke resultatet før bildet viser det.
- `with self.beat("id"):` viser første bit. `self.neste_tekst()` venter til biten som vises har stått klokka ut, og
  viser så neste. Kall den der bildet endrer seg, så teksten følger bildet (V5).
- `self.play(...)` venter aldri på teksten. `self.vis(...)` er det samme som `play` (fra før 2026-11-26).
  `self.les()` venter til biten har stått klokka ut, for noe som ikke skal skje før teksten er lest.
- Bildet teksten omtaler skal stå mens den vises. Bytt tema uten tom scene: `self.clear_stage(...)` og bygg det nye
  bildet i samme beat. Sjekken advarer med `lesing_tom_scene` når en bit står over en tom scene i mer enn 2 s, og med
  `lang_tekstbit` når en bit har over 8 ord.
- `self.hold(s)`: det viktigste (svaret, øyeblikket der vekten tipper) skal stå 3 til 5 s fra det kommer (V6). Gir
  klokka for lite, hold det.
- Regnesteg: hvert steg på egen linje som blir stående (maks tre-fire linjer), ikke transformasjoner der
  mellomstegene forsvinner på under et sekund. Fagord som brukes senere, står minst 4 s ved det de beskriver.
- `kapittel` per beat i briefen: kort tittel (2–5 ord) til kapittellisten. Den skal ikke røpe svaret (L3).

## Pedagogikk

Alle reglene for videoene står i `references/regler.md`: tempo og tekst (V), lengde og deling (L) og pedagogikk (G),
med grunnlag og hvem som bestemte. Les den før første video. Det viktigste av G-reglene:

- **Én idé per beat (G1).** Undertekst og bilde sier det samme.
- **Spørsmål først (G11), eksempel før definisjon (G5).** La eleven se sekanten bli tangent før ordet «derivert».
- **Ord ved det de beskriver (G3).** Korte etiketter ved objektet. Underteksten forteller, etiketten peker.
- **Ett regnesteg per animasjon, med regelen navngitt (G4).** `self.steg` for hvert steg.
- **Det som ikke endres, står stille (G8).** `TransformMatchingTex` med `{{ }}` rundt deler som beholdes. Ny likning
  på samme plass som den gamle (`RIGHT_ZONE.place(m, align="left")` for hvert steg).
- **Én utheving om gangen (G7)** med `FOCUS` (`set_color_by_tex`, `Indicate`, `Circumscribe`) før endringen skjer.
- **Høyst to representasjoner samtidig, og vis koblingen (G6):** samme farge for samme størrelse i graf og formel.
- **Bevegelse forklarer prosesser.** `ValueTracker` + `always_redraw` for størrelser som går mot en grense, vokser
  eller endres (Δx → 0, rentes rente over år, utvalgsstørrelse).
- **Maks tre-fire formellinjer synlig.** Fjern gamle steg (`FadeOut`) når de ikke trengs.
- **Svaret får ramme** (`SurroundingRectangle(..., color=RESULT)`) og et øyeblikk alene.
- **Ingen pynt (G2).** Gi hvert objekt en rolle, eller fjern det.
- **Farge er aldri eneste koding (G13):** fortegn med +/−, retning med pil.
- **Fargekod regnestykket (G16, brukerens beslutning):** samme tall eller del har samme farge i figur, regning og
  tekst. Operasjonen (·3 over og under, :4) får `OPERATION` og en egen form, så den skilles fra tallene.
- **Stillas etter nivå:** flere mellomregninger i 1P/2P, færre i R2/S2 (se tabellen).
- **Realistiske, egne tall.** Ikke kopier oppgaver fra lærebøker (opphavsrett). Lag egne eksempler.
- Norsk bokmål, du-form, norske begreper (stigningstall, vekstfaktor, avdrag, forventning).

## Oppskrifter (verifisert i 0.22)

```python
# Graf
axes = Axes(x_range=[0, 5, 1], y_range=[0, 6, 1], x_length=6, y_length=4.5,
            axis_config={"color": MUTED, "include_numbers": True, "font_size": 24})
LEFT_ZONE.place(axes)
g = axes.plot(lambda x: 0.2 * x**2, x_range=[0, 4], color=PRIMARY)   # hold y innenfor y_range
area = axes.get_area(g, x_range=[1, 3], color=FOCUS, opacity=0.8)   # under ca. 0,8 blir flaten for svak (< 3:1)
rects = axes.get_riemann_rectangles(g, x_range=[0, 4], dx=0.5, fill_opacity=0.8, color=FOCUS)
dots = axes.plot_line_graph([0, 1, 2], [1, 2, 1.5], add_vertex_dots=True)

# Live verdi
t = ValueTracker(1.0)
val = NbDecimal(1.0, num_decimal_places=2, color=FOCUS)
val.add_updater(lambda m: m.set_value(t.get_value()))
moving = always_redraw(lambda: Dot(axes.c2p(t.get_value(), f(t.get_value())), color=FOCUS))
self.play(t.animate.set_value(3), run_time=3)

# Likningssteg, kontrollert av Giac
e1 = self.steg(r"{{2x}} {{+3}} {{=11}}", giac="2*x+3=11")
e2 = self.steg(r"{{2x}} {{=8}}", giac="2*x=8")
e3 = self.steg(r"x = 4", giac="x=4", color=RESULT)
self.play(TransformMatchingTex(e1, e2))

# Tall fra briefens regning (regnet av Giac)
renter = self.regn("renter_serie")            # [10000.0, 8000.0, ...]
a = self.regn("terminbelop")                  # 46194.96
lab = MathTex(nb(a), r"\text{ kr}")          # 46 195 kr

# Normalfordeling og areal: tall fra Giac, ikke fra hukommelsen
p = self.cas("normal_cdf(0,1,1.96)-normal_cdf(0,1,-1.96)").tall   # 0.95

# Søyler og tabell
chart = BarChart(values=[3, 5, 2], bar_names=["A", "B", "C"], y_range=[0, 6, 1], x_length=6, y_length=4)
table = MathTable([["1", nb(2.5, 1)], ["2", nb(6.25, 2)]], col_labels=[MathTex("n"), MathTex("a_n")],
                  include_outer_lines=True)
cell = table.get_cell((2, 1))          # (rad, kolonne), 1-indeksert, rad 1 er kolonnetitlene
entry = table.get_entries((2, 2))

# Stablede søyler (lån, budsjett, fordeling). BarChart kan ikke stable; bygg på Axes så skalaen stemmer.
def stacked_bar(axes, x, parts, width=0.6):
    """parts: [(verdi, farge), ...] nederst først."""
    bar, y = VGroup(), 0
    for value, color in parts:
        p0, p1 = axes.c2p(x - width / 2, y), axes.c2p(x + width / 2, y + value)
        bar.add(Rectangle(width=p1[0] - p0[0], height=p1[1] - p0[1], fill_color=color,
                          fill_opacity=0.85, stroke_width=0).move_to((p0 + p1) / 2))
        y += value
    return bar
axes = Axes(x_range=[0, 6, 1], y_range=[0, 60000, 10000], x_length=7, y_length=4,
            axis_config={"color": MUTED, "font_size": 22}, y_axis_config={"include_numbers": True})
bars = VGroup(*[stacked_bar(axes, i + 1, [(40000, PRIMARY), (renter[i], MONEY)]) for i in range(5)])

# Geometri og vektorer
v = Arrow(ORIGIN, [2, 1, 0], buff=0, color=PRIMARY)
ang = Angle(Line(ORIGIN, RIGHT), Line(ORIGIN, UP), radius=0.4)
brace = BraceLabel(Line(ORIGIN, RIGHT * 2), r"\Delta x", DOWN)
```

```python
# Normalfordeling: tetthet, skravert intervall, linjer for ±σ. Live areal regnes i Python, sluttverdien fra Giac.
import math
mu, sigma = self.regn("mu"), self.regn("sigma")
pdf = lambda x: math.exp(-((x - mu) / sigma) ** 2 / 2) / (sigma * math.sqrt(2 * math.pi))
cdf = lambda x: (1 + math.erf((x - mu) / (sigma * math.sqrt(2)))) / 2
axes = Axes(x_range=[mu - 4 * sigma, mu + 4 * sigma, sigma], y_range=[0, 1.15 * pdf(mu), 1], x_length=7, y_length=3.5,
            axis_config={"color": MUTED, "font_size": 26}, x_axis_config={"include_numbers": True},
            y_axis_config={"include_ticks": False})
curve = axes.plot(pdf, color=PRIMARY)
mid = axes.get_area(curve, x_range=[mu - 2 * sigma, mu + 2 * sigma], color=FOCUS, opacity=0.8)
lines = VGroup(*[axes.get_vertical_line(axes.i2gp(mu + k * sigma, curve), color=MUTED, line_func=DashedLine)
                 for k in (-2, -1, 0, 1, 2)])
c = ValueTracker(mu)   # grensen glir
tail = always_redraw(lambda: axes.get_area(curve, x_range=[mu - 4 * sigma, c.get_value()], color=NEGATIVE, opacity=0.6))
p = DecimalNumber(cdf(mu), num_decimal_places=3, color=NEGATIVE)
p.add_updater(lambda m: m.set_value(cdf(c.get_value())))
self.play(c.animate.set_value(self.regn("grense")), run_time=3)
p.clear_updaters(); p.set_value(self.regn("haleareal"))   # sluttverdien fra Giac

# Riemann-summer: venstre endepunkt, fra 4 til 64 rektangler, live sum
rects = lambda n: axes.get_riemann_rectangles(g, x_range=[0, 4], dx=4 / n, input_sample_type="left",
                                              fill_opacity=0.8, stroke_width=0.5 if n > 16 else 1, color=FOCUS)
r = rects(4); total = DecimalNumber(self.regn("summer")[0], num_decimal_places=2)
for n, s in zip([8, 16, 64], self.regn("summer")[1:]):
    self.play(Transform(r, rects(n)), total.animate.set_value(s), run_time=1.5)
```

**Minste størrelser i 1080p** (mindre blir uleselig på mobil): formler i hovedregning `font_size` ≥ 40,
etiketter og live tall ≥ 30, aksetall ≥ 24, streker ≥ 2 (hjelpelinjer kan være 1,5).

Ting som ofte går galt: grafer som går over y-aksens toppverdi og inn i tittelen; etiketter på grafer som havner
oppå kurven; tekst som delvis dekker en søyle; `TransformMatchingTex` uten `{{ }}` gir en stygg fade av hele
likningen; objekter som vises i starten men aldri brukes igjen (gi hvert objekt en rolle, eller fjern det);
`self.remove(VGroup(a, b))` fjerner ingenting når `a` og `b` ble lagt til hver for seg (fjern dem enkeltvis, eller
bruk `clear_stage(keep)`).

## Brief

Feltene valideres (`anim/src/campus_anim/brief.py` eier skjemaet). Viktigst:
- `laeringsmal`: hva eleven skal forstå, ikke hva videoen viser.
- `regning`: tallene videoen bygger på, som Giac-uttrykk i rekkefølge. Senere navn kan bruke tidligere. `forventet`
  (tall eller liste) og `toleranse` lar `check` stoppe hvis bestillerens tall ikke stemmer:
  ```yaml
  regning:
    - navn: laan
      giac: "200000"
    - navn: terminbelop
      giac: "laan*0.05*1.05^5/(1.05^5-1)"
      forventet: 46195
      toleranse: 0.5
    - navn: renter_serie
      giac: "seq(0.05*(laan-40000*(k-1)),k,1,5)"
      forventet: [10000, 8000, 6000, 4000, 2000]
  ```
  Navn må ha minst to tegn (`x`, `e`, `i`, `pi` er opptatt i Giac).
- `kurs` styrer stillaset (se tabellen per alderstrinn i `references/regler.md`), ikke tempoet. Tekstklokka er lik
  for alle.
- `beats`: 4 til 8 steg (oppgavevideoer: ett per delmål, høyst tre). `skjerm` er instruks til deg. `tekst` er manus
  skrevet som tale: tekst i appen nå og fortellerstemme senere, som en liste med biter på høyst 8 ord, matte i
  `$...$`.
- `familie`: A likningssteg, B graf og grense, C statistikk og sannsynlighet, D økonomi og vekst over tid,
  E geometri og vektorer i 2D, F 3D (ikke støttet ennå). Se `references/pensumkart.md` for hva hver familie
  dekker i hvert kurs.
