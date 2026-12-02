r"""Regelmotoren leser teksten eleven og læreren ser (kort 016).

Bare typer her. Funksjonene bygges i ``motorer/regelmotor/tall.py``
(kortet ``port2-tall``) og ``motorer/regelmotor/formel.py`` (kortet
``formel-lesing``), som funksjoner på modulnivå, og modulene skal oppfylle
protokollene under. Regelmotoren bruker ikke SymPy (ADR-055,
``motorer/tests/test_motorgrensen.py``). Verdiene er ``fractions.Fraction``.

Tallene i elevteksten
---------------------

Prøvd 19.11.2026 mot de 50 leveringene i sporene fra kjøringene: ingen funn
på en riktig levering, og P01–P06 i
``utvikling/kort/utkast-port2/data/plantede-feil.json`` fanges.

Et tall i teksten er:

- Sifre, med desimalkomma: ``3,5`` og i formler ``3{,}5``. Et komma rett
  før et siffer er desimalkomma. Et komma før mellomrom skiller ord.
- Grupper på tre sifre med tusenskille: mellomrom, hardt mellomrom
  (U+00A0), smalt hardt mellomrom (U+202F), ``\,``, ``\ `` eller ``~``.
  ``24\,000`` og ``24 000`` er 24000.
- ``\frac{a}{b}`` med tall i teller og nevner er tre treff: brøken, ``a``
  og ``b``.
- Et tall med ``%`` eller ``\%`` etter seg er et prosenttall.
- Fortegnet leses ikke. Tallene sammenlignes uten fortegn. Fortegn er
  kontrollen ``formel_i_teksten`` og kontrollesingens sak.
- Tall i eksponenter leses som andre tall. Hevet ``²`` og ``³`` er ikke tall.
- Tallordene null til tjue (``en``, ``ett``, ``ei``, ``én``, ``to`` …
  ``tjue``) er tall bare for regelen «finnes» under, fordi «en» også er en
  artikkel.

Et tall *finnes* i teksten når absoluttverdien er lik et tall der, lik et
prosenttall delt på 100, eller lik et tallord. Et tall i teksten er
*forklart* når absoluttverdien, eller et prosenttall delt på 100, er lik en
av verdiene som forklarer. Tallene i en forklart brøk er forklart.

``kontroller_tall`` gir:

- ``mangler``: en verdi i ``ma_finnes`` finnes ikke så mange ganger som
  ``antall`` sier, eller et tall skrevet rett i et kontrolluttrykk finnes
  ikke og er ikke et omregningstall.
- ``uten_rolle``: et tall i teksten er ikke forklart. Forklaringen er
  ``forklarer`` og tallene skrevet rett i kontrolluttrykkene.
- ``ovrig_mangler``: et tall i ``ovrige`` finnes ikke.

Formlene
--------

En formel er det som står mellom ``\(`` og ``\)``. Delmengden under er
lukket. Alt annet gir ``Uleselig`` med biten som ikke kunne leses. Det er et
funn, aldri noe som hoppes over.

==========================================  ====================================
LaTeX                                       Uttrykksspråket
==========================================  ====================================
sifre, ``3{,}5``, ``3,5``, tusenskille      ``3.5``, ``24000``
``+``, ``-``, ``−`` (U+2212)                ``+``, ``-``
``\cdot``, ``\times``, ``·``, ``×``         ``*``
``\div``, ``/``, ``:`` som deletegn         ``/``
``\frac{a}{b}``, ``\dfrac``, ``\tfrac``     ``(a)/(b)``
``a^{n}``, ``a^n`` (ett tegn)               ``a^(n)``
``\sqrt{a}``, ``\sqrt[n]{a}``               ``sqrt(a)``, ``root(a, n)``
``(`` ``)``, ``\left(`` ``\right)``         ``(`` ``)``
``\pi``                                     ``pi``
én bokstav a–z, A–Z                         navnet, som må være deklarert
tall, bokstav, parentes, rot og brøk        underforstått gange: ``2x`` er
rett etter hverandre                        ``2*x``, ``3(x − 2)`` er ``3*(x-2)``
``=``, ``\approx``, ``≈``                   skiller leddene
``x \ne 0``, ``x ≠ 0``                      betingelse: bokstav, ``≠``, tall
``\text{…}``, ``\mathrm{…}`` sist i et ledd enhet eller ord, leses ikke
==========================================  ====================================

Eksempler fra leveringene i første kjøring:

- ``(−3 + 1)^2 + 3 \cdot 4 − 5`` er ``(-3+1)^(2)+3*4-5`` (f1-01).
- ``\frac{3x + 6}{4} = x − 1`` er ``(3*x+6)/(4)`` ``=`` ``x-1`` (f1-02 c).
- ``(2x − 6)(x + 4) = 0`` er ``(2*x-6)*(x+4)`` ``=`` ``0`` (f1-03 a).
- ``x^{2} − 4x = 12`` er ``x^(2)-4*x`` ``=`` ``12`` (f1-03 b).
- ``\frac{3}{4}+\frac{5}{8}−\frac{1}{2}=\frac{6}{8}+\frac{5}{8}−\frac{4}{8}``
  er to ledd (f1-05).
- ``d = \sqrt{468} \approx 21{,}6`` er ``d`` ``=`` ``sqrt(468)`` ``≈``
  ``21.6`` (f2-01 c).
- ``475 + 3{,}80x = 799 + 2{,}60x`` er ``475+3.80*x`` ``=``
  ``799+2.60*x`` (f2-03).
- ``24\,000 \cdot 1{,}035^{8} \approx 31\,603{,}42`` er
  ``24000*1.035^(8)`` ``≈`` ``31603.42`` (f2-05 c).
- ``=\frac{7}{8}`` starter med ``=`` og fortsetter fra leddet før.
- ``x \ne 0`` er en betingelse (``x`` ``≠`` ``0``), fra den andre
  kjøringen 19.11.2026 (f1-02 c, x i nevner).

Ikke med, og derfor uleselig: ``\%``, ``\pm``, ulikheter, ``≠`` i annen
form enn betingelsen over, absoluttverdi,
hakeparenteser, indekser (``x_1``), funksjonsnavn (``f(x)``), og bokstaver
som enheter (``5 m``). Enheter står etter formelen eller i ``\text{}``.

Et steg
-------

``les_steg`` deler en stegtekst i formlene og teksten mellom dem, i
rekkefølge. To formler med bare ordet «eller» og mellomrom mellom seg har
``etter_eller`` satt på den andre. Tallene i teksten mellom formlene leses
med ``les_tall``.
"""

from collections.abc import Mapping, Sequence
from fractions import Fraction
from typing import Final, Literal, Protocol

from pydantic import BaseModel, ConfigDict

#: Tall som kan stå i en kontroll eller et regnesteg uten å stå i teksten:
#: omregning mellom enheter og prosent, halvering og dobling.
OMREGNINGSTALL: Final = frozenset(
    Fraction(n) for n in (1, 2, 7, 10, 12, 24, 52, 60, 100, 365, 1000, 3600)
)

#: Tallordene som teller for «finnes».
TALLORD: Final = {
    "null": 0,
    "en": 1,
    "én": 1,
    "ei": 1,
    "ett": 1,
    "to": 2,
    "tre": 3,
    "fire": 4,
    "fem": 5,
    "seks": 6,
    "sju": 7,
    "syv": 7,
    "åtte": 8,
    "ni": 9,
    "ti": 10,
    "elleve": 11,
    "tolv": 12,
    "tretten": 13,
    "fjorten": 14,
    "femten": 15,
    "seksten": 16,
    "sytten": 17,
    "atten": 18,
    "nitten": 19,
    "tjue": 20,
}


class _Modell(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Talltreff(_Modell):
    """Ett tall i en tekst. ``verdi`` er uten fortegn, ``negativ`` sier om det har minus foran."""

    #: Teksten slik den sto, for eksempel ``3{,}5`` eller ``20 %``.
    tekst: str
    #: Verdien som brøk i uttrykksspråket, for eksempel ``7/2``.
    verdi: str
    #: Tegnposisjonen i teksten.
    start: int
    slutt: int
    type: Literal["tall", "prosent", "brok", "tallord"]
    #: Sant når tallet står inne i en formel.
    i_formel: bool
    #: Et minustegn rett foran tallet, uten mellomrom, etter noe som ikke er et tall eller en
    #: formel: ``−4`` i «−4, −1, 0» og ``(−3`` (kort 027).
    negativ: bool = False
    #: Et minustegn som regnetegn rett foran tallet: 2 i ``3x - 2`` (kort 036). Tallet kan da være
    #: et negativt ledd, som konstanten −2 i en funksjonsregel.
    etter_minus: bool = False
    #: Tallet er et prosenttall: ``20 %``, ``20\\%``, ``20 prosent`` eller ``tjue prosent``.
    prosent: bool = False


class Tallkrav(_Modell):
    """En verdi som skal finnes i teksten, med stien funnet skal ha."""

    sti: str
    verdi: str
    antall: int


class Tallavvik(_Modell):
    """Speiler ``TallavvikSkjema`` i ``harness/src/kontrakt/v2/regnemotor.ts``."""

    type: Literal["mangler", "uten_rolle", "ovrig_mangler"]
    sti: str
    tekst: str
    verdi: str


class Formel(_Modell):
    """En formel lest til uttrykksspråket."""

    #: Leddene. ``deler[0]`` er det første leddet etter en innledende relasjon.
    deler: list[str]
    #: Relasjonen før hvert ledd etter det første. Har ``starter_med`` en
    #: relasjon, er den med i ``relasjoner`` først, og listen er like lang som
    #: ``deler``.
    #: ``≠`` bare i en betingelse, som har nøyaktig to ledd.
    relasjoner: list[Literal["=", "≈", "≠"]]
    starter_med: Literal["=", "≈"] | None
    #: Bokstavene i formelen, sortert.
    bokstaver: list[str]


class Formeltreff(_Modell):
    """En formel i et steg, lest eller ikke."""

    formel: Formel | None
    #: Meldingen fra ``Uleselig`` når formelen ikke kunne leses.
    uleselig: str | None
    #: Bare «eller» og mellomrom står mellom denne formelen og den før.
    etter_eller: bool
    start: int
    slutt: int


class Steglesing(_Modell):
    formler: list[Formeltreff]
    #: Teksten utenfor formlene: før den første, mellom hver, og etter den
    #: siste. Én lengre enn ``formler``.
    tekst_utenfor: list[str]


class Uleselig(Exception):
    """En formel er utenfor delmengden. ``melding`` er på norsk og viser biten."""

    def __init__(self, melding: str) -> None:
        super().__init__(melding)
        self.melding: str = melding


class Tallmotor(Protocol):
    """Funksjonene i ``motorer/regelmotor/tall.py`` (kortet ``port2-tall``)."""

    def les_tall(self, tekst: str) -> list[Talltreff]:
        """Alle tallene i teksten, også i formlene, i rekkefølge."""
        ...

    def kontroller_tall(
        self,
        tekster: list[tuple[str, str]],
        ma_finnes: list[Tallkrav],
        kontrolluttrykk: list[tuple[str, str]],
        forklarer: list[str],
        ovrige: list[str],
        kontrollenheter: Mapping[str, Sequence[str]] | None = None,
    ) -> list[Tallavvik]:
        """Reglene over. ``tekster`` og ``kontrolluttrykk`` er par av sti og tekst.
        ``kontrollenheter`` er enhetene hver kontroll regner med, etter stien (tiltak T11).

        Avvikene kommer i rekkefølgen ``ma_finnes``, tallene i
        kontrolluttrykkene, tallene i tekstene, ``ovrige``.
        """
        ...


class Formelmotor(Protocol):
    """Funksjonene i ``motorer/regelmotor/formel.py`` (kortet ``formel-lesing``)."""

    def les_formel(self, latex: str) -> Formel:
        """Leser én formel uten ``\\(`` og ``\\)``. Kaster ``Uleselig``."""
        ...

    def les_steg(self, tekst: str) -> Steglesing:
        """Formlene og teksten mellom dem i en stegtekst. Kaster ikke."""
        ...
