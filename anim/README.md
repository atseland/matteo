# campus-anim

Motor for pedagogiske mattevideoer i 3Blue1Brown-stil, laget for at agenter skal kunne lage dem ut fra en brief.
Bygget på ManimCE 0.22.1 (docs: https://docs.manim.community/en/v0.22.1/).

Agenter: les `../.claude/skills/manim-video/SKILL.md`. Den eier arbeidsflyten og reglene for scener.

## Oppsett (én gang per maskin)

Alt kommer gjennom mise (`~/ATSeland/maskin/installer.sh`): ffmpeg og TinyTeX (med LaTeX-pakkene Manim trenger), og
cairo og pkg-config fra conda-forge med pixi, fordi pycairo må bygges mot cairo på macOS.

```sh
npm run cas:fetch          # i roten: Giac (WebAssembly), samme CAS som appen og veilederen bruker
cd anim
PKG_CONFIG_PATH=~/.pixi/envs/cairo/lib/pkgconfig PATH=~/.pixi/envs/cairo/bin:$PATH uv sync
uv run pytest
```

Giac kjører som én varm prosess (`scripts/cas.ts --serve` i roten, startet av `giac_wasm.py`): ca. 1,6 s oppstart
per kjøring, deretter millisekunder per oppslag. Ingen egen Giac-installasjon trengs.

## Kommandoer

| Kommando | Hva |
|---|---|
| `uv run campus-anim new <id> --kurs R1 --familie B` | Ny mappe `videos/<id>/` med brief- og scenemal |
| `uv run campus-anim check <id eller mappe>` | Brief + lint + utkast-render med layoutsjekk, `check/rapport.json` og kontaktark |
| `uv run campus-anim render <id eller mappe> [--kvalitet utkast\|full]` | Video til `<mappe>/out/` |
| `uv run campus-anim cas "<uttrykk>" [--steg] [--video <id>]` | Regn med Giac: eksakt, forenklet, desimal, LaTeX, mellomsteg |
| `uv run pytest` | Kontrakttester (ca. 5 s) |
| `uv run ruff check src tests && uv run pyright` | Lint og typer |

## Struktur og eierskap

| Del | Eier |
|---|---|
| `src/campus_anim/brief.py` | Briefskjemaet (kontrakten bestiller ↔ agent) |
| `src/campus_anim/theme.py` | Farger, soner, norsk LaTeX og tallformat |
| `src/campus_anim/scene.py` | `CampusScene`: tittel, beats, undertekst, lesetid, opptak til sjekk |
| `src/campus_anim/cas.py` | Giac: kall, verdier, kontroll av regnesteg (ok/feil/uavklart) |
| `src/campus_anim/giac_wasm.py` | Giac (WebAssembly) gjennom `scripts/cas.ts --serve`, mellomsteg og LaTeX som Giac 2.0 |
| `src/campus_anim/layout.py` | Layoutreglene (overlapp, utenfor bildet, undertekstsonen) |
| `src/campus_anim/lint.py` | Forbudte API-er og beats mot brief |
| `src/campus_anim/contact.py` | Kontaktark |
| `src/campus_anim/cli.py` | Kommandoene |
| `examples/` | Referansescener per familie; agenter kopierer mønstre herfra |
| `videos/` | Produserte videoer: `brief.yaml` + `scene.py` i git, render (`out/`, `check/`, `.media/`) utenfor |

## Beslutninger

- ManimCE, ikke ManimGL: dokumentert, releaser jevnlig, LLM-er treffer API-et best (brukeren, 2026-11-20).
- Videoer lages på forhånd, ikke på bestilling i sanntid (brukeren, 2026-11-21).
- Ingen tale i første versjon; `tekst` per beat vises som undertekst og blir fortellerstemme senere (brukeren).
- LaTeX (TinyTeX) i stedet for Typst: `TransformMatchingTex` holder uendrede deler i ro (forslag fra Claude, testet).
- Tynn motor uten eget animasjonsspråk; agenten skriver vanlig Manim (forslag fra Claude).
- Grensesnitt: CLI + Claude Code-skill nå, MCP som tynt lag senere (forslag fra Claude).
- Giac som CAS for å regne og kontrollere matematikken (brukeren, 2026-11-22). Giac er GPL; uproblematisk så
  lenge det bare kjører hos oss og lager videoer. Må vurderes på nytt hvis giac.js skal sendes til elevers nettleser.
- Én Giac i hele Math-RAG: WebAssembly-utgaven (Giac 1.9) erstatter `icas` (Giac 2.0 fra conda-forge), for minst
  mulig plass på serveren og raskere oppslag (brukeren, 2026-12-02). Paritet er bevist på alle 271 ulike Giac-kall
  fra 30 videoer: identiske svar, identisk LaTeX etter fire formregler (`tex_like_giac2`), og identiske
  `check`-rapporter. `tests/test_giac_parity.py` spiller opptaket av ved hver testkjøring. `icas` kan fortsatt velges
  med `CAMPUS_ANIM_GIAC_BACKEND=icas` (og `CAMPUS_ANIM_GIAC` som sti) for nye sammenligninger.
- Regnesteg har tre utfall, og bare et motbevis fra Giac gir feil; resten er advarsel (forslag fra Claude).
- Pedagogiske regler G1–G16, lesetempo per kurs, fargeblind-tryggere palett og «les først»-timing for undertekst
  uten tale (forslag fra Claude under brukerens «du bestemmer», 2026-11-22). Lesetempo per kurs og «les først» er
  erstattet 2026-11-26, se under.
- Alle `DecimalNumber` gjøres norske (komma, mellomrom som tusenskille) ved å patche ManimCE 0.22.1 i `theme.py`;
  må testes på nytt ved oppgradering av Manim (forslag fra Claude).
- Undertekst-timing endret etter review av fem demovideoer (Fable 5.2, som lærer og med 13-åringens øyne,
  2026-11-24): bildet teksten omtaler skal stå mens den leses (`self.vis`), tekst kan deles i korte biter
  (`tekst` som liste, `self.neste_tekst()`), standard hold er 2 s og `self.hold()` brukes for resultater.
  Sjekken advarer om lesing over tom scene og for lange tekstbiter. Giac-loggen får beatet der steget vises.
  Beats har `kapittel` (kort tittel til nettsidens kapittelliste). Rapporten har `tekster` med tider.
- Tekstklokka (eierens valg 2026-11-26, ADR-052): én klokke for alle kurs, ord / 2,5 + 1 s per tekstbit, animasjonen
  går mens teksten står, ingen fast pause etter beatet, og høyst 8 ord per bit. Alle reglene for videoene står i
  `../.claude/skills/manim-video/references/regler.md` (ADR-053).


## I Math-RAG (Mattelæreren)

Kopiert inn 2026-12-02 fra `campus/anim` (arkiv), uten de produserte videoene (de hørte til andre kurs). Skillet ligger
i `.claude/skills/manim-video/` og paletten i `palett/` i roten av repoet, som i campus. Endret her: Giac går gjennom
WebAssembly-utgaven i repoet (se Beslutninger), og `run()` kan logge hvert kall (`CAMPUS_ANIM_CAS_LOGG`) til
paritetsopptak.
