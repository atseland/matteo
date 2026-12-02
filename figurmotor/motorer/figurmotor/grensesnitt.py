r"""Figurmotoren: grafer i koordinatsystem og plane figurer med mål (kort 024, G2).

Bare typer her. Speiler ``harness/src/kontrakt/prove/figur.ts``, der det
står hvordan figuren blir til, og hva porten og kontrolleseren får. Endres
den ene siden, endres den andre i samme commit. Grafen tegnes i
``tegning.py`` (kortet ``figurmotor-graf``), den plane figuren i
``planfigur.py`` (spor B, ADR-125).

Graf og plan figur med mål er spesifisert. Romfigur, sammensatt figur,
figurmønster og flytskjema er utenfor (mandatet, G2).

Regning
-------

Tallene og uttrykkene følger uttrykksspråket i
``motorer/regnemotor/grensesnitt.py``. Figurmotoren regner dem ut gjennom
regnemotoren, ikke med SymPy selv (``test_motorgrensen.py``). Trenger den
nye kall, for eksempel verdier av en funksjon i mange punkter, legges de i
en ny fil i ``motorer/regnemotor/`` som kortet fører inn i ``TILLATT``.

Det motoren avviser (``Figurfeil``)
-----------------------------------

- ``vindu``: ``x_min`` er ikke mindre enn ``x_maks``, ``y_min`` er ikke
  mindre enn ``y_maks``, et steg er ikke positivt, en akse får flere enn 40
  steg, eller en rett linje går gjennom færre enn to punkter der rutenettet
  krysser (ADR-172; bare med ``sjekk_kryss``, for grafen i oppgaven, ADR-210).
- ``uttrykk``: et tall eller uttrykk kan ikke leses, eller en funksjon
  bruker et annet navn enn ``x``.
- ``udefinert``: en funksjon er ikke definert og reell i hele ``[fra, til]``
  (deling på null, rot av et negativt tall).
- ``utenfor``: ``fra`` eller ``til`` er utenfor x-aksen, ``fra`` er ikke
  mindre enn ``til``, eller et punkt er utenfor vinduet.
- ``navn``: to funksjoner eller to punkter har samme navn.
- ``for_mange``: flere funksjoner eller punkter enn skjemaet tillater.

For en plan figur i tillegg (reglene står i ``planfigur.py``):

- ``navn``: to punkter har samme navn, eller et navn viser til et punkt som
  ikke finnes.
- ``form``: en mangekant, et linjestykke, en vinkel eller en sirkel kan ikke
  tegnes som den er bestilt (punkter som faller sammen, en mangekant som
  krysser seg selv eller ikke har areal, en vinkel på 0° eller 180°).
- ``maal``: et mål i et merke stemmer ikke med figuren, et merke er verken et
  mål eller en ukjent (som «seks cm», ADR-171), eller en vinkel som er merket
  rett, er ikke 90°.

For en graf i løsningsforslaget (figursteget, spor B):

- ``svar``: en funksjon i grafen er ikke lik et av uttrykkene grafen skal vise
  (svaret i deloppgaven) for alle x, eller et punkt er ikke et svar
  (``Losningssvar``).

Meldingen er på norsk, til skriveren, og sier hva som må rettes. ``sti`` er
en JSON-peker i grafen.

Tegningen
---------

Stilen fra ``GENERERINGSGRUNNLAG.md`` §10: hvit bakgrunn, desimalkomma på
aksene, aksene har navn, én farge per funksjon, punkter med stor bokstav,
kursive funksjonsnavn. Grafen er i målestokk. SVG-en har ingen skript og
ingen lenker til filer utenfor.

``beskrivelse`` er det eleven kan lese, på norsk: aksene med navn, fra, til
og steg, hver funksjon med merket (eller «uten merke»), punktene den går
gjennom der rutenettet krysser (``lesbare_punkter``), og hvert punkt med
koordinatene når de vises. Vises de ikke, står det hvor punktet ligger, og om
det er der rutenettet krysser: eleven ser plassen, så kontrolleseren får den
(sluttreview 1, funn 2). Funksjonsuttrykket står bare der merket viser det.

``lesbare_punkter`` er punktene ``(x, f(x))`` der ``x`` er på et
rutenettsteg i ``[fra, til]`` og ``f(x)`` er eksakt på et rutenettsteg i
y-aksen, i stigende ``x`` for hver funksjon, og deretter de markerte punktene
uten koordinater som ligger der rutenettet krysser, med navnet på punktet i
``funksjon``.
Høyst 4 · 41 + 8.

``elevtekst`` er merkene og aksenavnene, med stien i grafen, for
kontrollen ``tall``. Tallene på aksene er ikke med.

Ikke prøvd: hvordan SVG-en ser ut i appen og i Word, og om beskrivelsen er
nok for kontrolleseren.
"""

from typing import Annotated, Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field

from motorer.regnemotor.grensesnitt import Uttrykk
from motorer.regnemotor.grensesnitt_v2 import Bokstav

Merke = Annotated[str, Field(min_length=1, max_length=80)]
Punktnavn = Annotated[str, Field(pattern=r"^[A-Z]$")]

Figurfeilkode = Literal[
    "vindu", "uttrykk", "udefinert", "utenfor", "navn", "for_mange", "form", "maal", "svar"
]


class _Modell(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Graffunksjon(_Modell):
    navn: Bokstav
    uttrykk: Uttrykk
    fra: Uttrykk
    til: Uttrykk
    merke: Merke | None


class Grafpunkt(_Modell):
    navn: Punktnavn
    x: Uttrykk
    y: Uttrykk
    vis_koordinater: bool


class Graf(_Modell):
    x_min: Uttrykk
    x_maks: Uttrykk
    x_steg: Uttrykk
    y_min: Uttrykk
    y_maks: Uttrykk
    y_steg: Uttrykk
    x_navn: Merke
    y_navn: Merke
    funksjoner: Annotated[list[Graffunksjon], Field(max_length=4)]
    punkter: Annotated[list[Grafpunkt], Field(max_length=8)]


class NavngittPunkt(_Modell):
    """Et koordinatpar fra svarene med navnet på punktet: ett tallsvar for x og ett for y, der
    `gjelder` nevner punktet og aksen («x-koordinaten til A»)."""

    navn: Annotated[str, Field(pattern=r"^[A-ZÆØÅ]$")]
    x: Uttrykk
    y: Uttrykk


class Losningssvar(_Modell):
    """Svarene i deloppgaven, for en graf i løsningsforslaget (figursteget, spor B, ADR-166).

    - ``uttrykk``: svarene som er uttrykk i ``x``. Hver funksjon i grafen er lik ett av dem, eller
      en funksjon ``tekster`` gir, for alle x, og hvert av dem er tegnet (ADR-211).
    - ``punkter``: koordinatparene svarene gir med navn. Et punkt i løsningsgrafen er nøyaktig
      paret med samme navn; har grafen bare punkter, er hvert par tegnet (ADR-211).
    - Grafen i løsningsforslaget viser minst én funksjon eller ett punkt (ADR-211).
    """

    uttrykk: Annotated[list[Uttrykk], Field(max_length=32)]
    #: Ikke brukt etter ADR-211 (punkter i løsningsgrafen er et funn); står til speilet i
    #: måleapparatet (spor D, ADR-178) er endret.
    tall: Annotated[list[Uttrykk], Field(max_length=32)] = []
    par: Annotated[list[tuple[Uttrykk, Uttrykk]], Field(max_length=16)] = []
    punkter: Annotated[list[NavngittPunkt], Field(max_length=16)] = []
    #: Teksten eleven leser (instruks, situasjon, deloppgaven). En funksjon den gir
    #: (``\(f(x) = 2x + 1\)``), er også en graf løsningsforslaget kan vise (ADR-170).
    tekster: Annotated[list[Annotated[str, Field(max_length=4000)]], Field(max_length=4)] = []


class Planpunkt(_Modell):
    navn: Punktnavn
    x: Uttrykk
    y: Uttrykk
    vis_navn: bool


class Mangekant(_Modell):
    hjorner: Annotated[list[Punktnavn], Field(min_length=3, max_length=8)]
    fylt: bool


Strek = Literal["hel", "stiplet"]


class Linjestykke(_Modell):
    fra: Punktnavn
    til: Punktnavn
    strek: Strek
    merke: Merke | None


class Vinkel(_Modell):
    toppunkt: Punktnavn
    fra: Punktnavn
    til: Punktnavn
    rett: bool
    merke: Merke | None


class Sirkel(_Modell):
    sentrum: Punktnavn
    gjennom: Punktnavn
    strek: Strek


class Planfigur(_Modell):
    punkter: Annotated[list[Planpunkt], Field(min_length=2, max_length=12)]
    mangekanter: Annotated[list[Mangekant], Field(max_length=3)]
    linjestykker: Annotated[list[Linjestykke], Field(max_length=16)]
    vinkler: Annotated[list[Vinkel], Field(max_length=8)]
    sirkler: Annotated[list[Sirkel], Field(max_length=2)]


class LesbartPunkt(_Modell):
    funksjon: Bokstav
    x: Uttrykk
    y: Uttrykk


class Elevtekst(_Modell):
    sti: Annotated[str, Field(min_length=1)]
    tekst: Merke


class Tegning(_Modell):
    svg: Annotated[str, Field(min_length=1)]
    #: PNG i 300 dpi i base64, når forespørselen ber om det.
    png: Annotated[str, Field(min_length=1)] | None
    beskrivelse: Annotated[str, Field(min_length=1, max_length=4000)]
    lesbare_punkter: Annotated[list[LesbartPunkt], Field(max_length=200)]
    elevtekst: Annotated[list[Elevtekst], Field(max_length=40)]


class Figurfeil(Exception):
    """Grafen kan ikke tegnes. Gis til skriveren som funn i kontrollen ``figur``."""

    def __init__(self, kode: Figurfeilkode, sti: str, melding: str) -> None:
        super().__init__(melding)
        self.kode: Figurfeilkode = kode
        self.sti = sti
        self.melding = melding


class Figurmotor(Protocol):
    """Implementeres i ``motorer/figurmotor/tegning.py``."""

    def tegn_graf(
        self,
        graf: Graf,
        med_png: bool = False,
        svar: Losningssvar | None = None,
        sjekk_kryss: bool = False,
    ) -> Tegning:
        """Tegner grafen, eller kaster ``Figurfeil``. Samme graf gir samme svar."""
        ...


class Planfigurmotor(Protocol):
    """Implementeres i ``motorer/figurmotor/planfigur.py``."""

    def tegn_planfigur(self, planfigur: Planfigur, med_png: bool = False) -> Tegning:
        """Tegner figuren, eller kaster ``Figurfeil``. Samme figur gir samme svar."""
        ...
