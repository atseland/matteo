# Figurmotoren

Kopiert fra prøvegeneratoren (`provegenerator-ungdomsskole`, commit `8590673`, 2026-11-25).
Tegner grafer (`tegning.py`) og plane figurer (`planfigur.py`) med matplotlib. Kontrakten står i
`grensesnitt.py`.

## Mandatet i campus (brukerens beslutning, 25.11.2026)

- Figurmotoren brukes og forbedres her uten hensyn til prøvegeneratoren. Grensene og omfanget fra
  prøvegeneratorens mandat (G2: bare graf og plane figurer med mål, ikke 3D, mønstre eller sammensatte
  figurer, høyst 12 punkter og 3 mangekanter) gjelder ikke i campus.
- Universell utforming gjelder som opprinnelig tenkt. Dokumentasjonen står i `docs/uu/`.
- Trenger demoen en figur fra Campus, kopieres den med figurmotoren og forbedres med tanke på UU.

Med er bare det figurmotoren trenger: `motorer/figurmotor/`, fem filer fra `motorer/regnemotor/`
(med `enheter.json`) og tre fra `motorer/regelmotor/`. Importene heter fortsatt `motorer.…`, som i
prøvegeneratoren.

Ikke med: broen (`motorer/bro/`), som kobler motorene til prøvegeneratorens TypeScript-app. De fem
testene som går gjennom broen, er holdt utenfor i `pyproject.toml`.

## Kjør testene

```sh
cd figurmotor
uv run pytest
```

## I Math-RAG (Mattelæreren)

Kopiert inn 2026-12-02 fra `campus/figurmotor`. Paletten ligger i `palett/palett.json` i roten av repoet,
felles med videomotoren (`anim/`), som i campus. Motoren selv er uendret.

### Utvidelse: sammensatte figurer (`motorer/figurmotor/scene.py`)

Graf- og planfigurmotoren er strenge med vilje, fordi de lager figurer til nye oppgaver. For å
gjenskape figurer som finnes fra før (eksamensfigurer) trengs et friere lag. `scene.py` gir det, med
samme stil, palett og SVG-rensing som motoren:

- koordinatsystem med eller uten tall, rutenett, hjelperutenett og piler i én eller begge ender
- funksjoner (uttrykk i `x`, også stykkevise med `where`), asymptoter, parameterkurver
- endepunkter i norsk intervallnotasjon: `bracket` (lukket, `[ ]`), `chevron` (åpen, `⟨ ⟩`), og
  prikk, ring og pil
- punkter, linjestykker, vektorpiler, linjer, mangekanter med fyll og skravur, områder mellom kurver
- rette vinkler, vinkelbuer, sirkler, ellipser, buer, rektangler, krøllparentes, tekst med mathtext
- flere paneler i rutenett (`Scene.grid`) og parallellprojeksjon for romfigurer (`Projection`)
- `raw` som nødutgang til matplotlib

Ny kode i utvidelsen er på engelsk (prosjektregel i Math-RAG); motoren beholder sine norske navn.

```sh
cd figurmotor
uv run python -m motorer.figurmotor.render_scene sti/til/figur.py --compare original.png
uv run pytest
```

En figur er en Python-fil med `figure() -> Scene`. `render_scene` skriver `.svg`, `.png` og, med
`--compare`, et bilde med originalen og gjengivelsen side om side.
