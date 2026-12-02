r"""Figurmotoren tegner grafer i koordinatsystem (kortet ``figurmotor-graf``).

Oppfyller ``Figurmotor`` i ``grensesnitt.py``, der reglene står. Funksjonen
``tegn_graf`` ligger på modulnivå. Det som er avgjort her, og som
grensesnittet ikke sier:

Tallene
-------

- Alle tall i grafen regnes av ``regning`` og må være rasjonale. ``sqrt(2)``
  og ``pi`` gir ``uttrykk``. Steget må ha endelig desimalutvikling (``0.5``,
  ikke ``1/3``), så tallene på aksen kan skrives med desimalkomma.
- Rutenettet går gjennom multiplene av steget, så 0 alltid er en strek.
  Aksene krysser i 0 når 0 er i vinduet, ellers ved kanten.
- Kurven tegnes fra verdier ``regning`` har regnet i ``PROVER`` jevne punkter
  og i hver rutenettstrek. Ingen annen kode regner funksjonen. Verdiene som
  vises (``lesbare_punkter``, aksetallene, koordinatene), er eksakte.
- Koordinater som vises, må ha endelig desimalutvikling. Med desimalkomma i
  en koordinat skilles de med semikolon: ``A(0,5; 3)``.

Feilene som ikke har en egen kode
---------------------------------

- En formel i et merke eller aksenavn som ikke kan settes: ``uttrykk``.
- Når det ikke kan avgjøres om funksjonen er definert: ``uttrykk``, aldri
  ``udefinert``.
- En funksjon som ikke er synlig noe sted i vinduet: ``utenfor``.
- En beskrivelse som blir lengre enn 4000 tegn: ``for_mange``.

Tegningen
---------

Matplotlib uten skjerm, med ``Figure`` direkte og egne innstillinger, så
ingenting globalt endres. Tekst tegnes som kurver, så figuren ser lik ut uten
skriften. Skriften er DejaVu Sans fra matplotlib, fordi Andika (ADR-030) ikke
ligger i repoet. ``\(...\)`` i merkene settes med matplotlibs mathtext.
SVG-en har ingen DOCTYPE, ingen metadata, ingen skript og bare interne
lenker (``#id``).
"""

import base64
import io
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Final, Literal

import matplotlib
from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.font_manager import FontProperties
from matplotlib.mathtext import MathTextParser
from matplotlib.transforms import Bbox

from motorer.figurmotor.grensesnitt import (
    Elevtekst,
    Figurfeil,
    Figurfeilkode,
    Graf,
    Graffunksjon,
    LesbartPunkt,
    Losningssvar,
    Tegning,
)
from motorer.regelmotor.formel import FUNKSJONSNAVN, les_formel
from motorer.regelmotor.grensesnitt import Uleselig
from motorer.regelmotor.tall import er_artikkel, les_tall
from motorer.regnemotor import funksjon, regning
from motorer.regnemotor.grensesnitt import Regnefeil

VARIABEL: Final = "x"
MAKS_STEG: Final = 40
MAKS_FUNKSJONER: Final = 4
MAKS_PUNKTER: Final = 8
MAKS_BESKRIVELSE: Final = 4000
#: Antall like lange biter kurven deles i. Rutenettstrekene kommer i tillegg.
PROVER: Final = 160

#: Én farge per funksjon [GG §10], med navnet beskrivelsen bruker.
FARGER: Final = (("#1f5fbf", "blå"), ("#c62828", "rød"), ("#2e7d32", "grønn"), ("#7b1fa2", "lilla"))

#: Største side i en rute, og største bredde og høyde for rutenettet, i tommer.
_RUTE: Final = 0.45
_BREDDE: Final = 5.6
_HOYDE: Final = 4.8
_MINSTE_AKSE: Final = 1.2
#: Hvor ofte det kan stå tall ved strekene: ved hver, annenhver, hver fjerde ...
_HVER: Final = {
    1: "hver strek",
    2: "annenhver strek",
    4: "hver fjerde strek",
    5: "hver femte strek",
    10: "hver tiende strek",
}
#: Tallene ved strekene, i punkter.
_TALLSTORRELSE: Final = 9

_INNSTILLINGER: Final[dict[Any, Any]] = {
    "svg.hashsalt": "figurmotor-graf",
    "svg.fonttype": "path",
    "font.family": "DejaVu Sans",
    "mathtext.fontset": "dejavusans",
    "axes.unicode_minus": True,
    "path.simplify": False,
}

#: Bak merkene, som er plassert der de ikke dekker kurver eller akser.
_BAKGRUNN: Final = {"boxstyle": "square,pad=0.15", "facecolor": "white", "edgecolor": "none"}


# ---------------------------------------------------------------------------
# Tallene
# ---------------------------------------------------------------------------


def _feil(kode: Figurfeilkode, sti: str, melding: str) -> Figurfeil:
    return Figurfeil(kode, sti, melding)


def _fra_regnefeil(feil: Regnefeil, sti: str, hva: str) -> Figurfeil:
    """En feil fra regnemotoren som ``Figurfeil``.

    Bare det som er avgjort udefinert, er ``udefinert``. Det som ikke kunne
    avgjøres, er ``uttrykk``.
    """
    kode: Figurfeilkode = "udefinert" if funksjon.er_udefinert(feil) else "uttrykk"
    return _feil(kode, sti, f"{hva}: {feil.melding}")


def _endelig(verdi: Fraction) -> bool:
    nevner = verdi.denominator
    for faktor in (2, 5):
        while nevner % faktor == 0:
            nevner //= faktor
    return nevner == 1


def _desimal(verdi: Fraction) -> str:
    """Et tall med endelig desimalutvikling, med punktum, som i uttrykksspråket."""
    assert _endelig(verdi)
    fortegn = "-" if verdi < 0 else ""
    verdi = abs(verdi)
    heltall, rest = divmod(verdi.numerator, verdi.denominator)
    sifre = ""
    while rest:
        rest *= 10
        siffer, rest = divmod(rest, verdi.denominator)
        sifre += str(siffer)
    return f"{fortegn}{heltall}" + (f".{sifre}" if sifre else "")


def _uttrykk(verdi: Fraction) -> str:
    """Et rasjonalt tall i uttrykksspråket: ``-2``, ``0.5`` eller ``1/3``."""
    if _endelig(verdi):
        return _desimal(verdi)
    return f"{verdi.numerator}/{verdi.denominator}"


def _norsk(verdi: Fraction) -> str:
    """Et tall slik eleven ser det: desimalkomma og minustegn."""
    return _desimal(verdi).replace(".", ",").replace("-", "−")


def _koordinater(x: Fraction, y: Fraction) -> str:
    skille = "; " if not (x.denominator == 1 and y.denominator == 1) else ", "
    return f"({_norsk(x)}{skille}{_norsk(y)})"


def _les_tall(tekst: str, sti: str, hva: str) -> Fraction:
    """Et tall i grafen, eksakt. Navn avvises før noe regnes."""
    try:
        if navn := sorted(funksjon.navn_i(tekst)):
            raise _feil("uttrykk", sti, f"{hva} er et tall og kan ikke ha navnet «{navn[0]}».")
        brok = regning.som_brok(regning.eksakt(tekst, {}))
    except Regnefeil as feil:
        raise _fra_regnefeil(feil, sti, hva) from None
    if brok is None:
        raise _feil(
            "uttrykk",
            sti,
            f"{hva} må være et rasjonalt tall, som 2, -0.5 eller 1/4, ikke «{tekst}».",
        )
    return brok


# ---------------------------------------------------------------------------
# Vinduet
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Akse:
    min: Fraction
    maks: Fraction
    steg: Fraction
    navn: str
    #: Rutenettstrekene: multiplene av steget i ``[min, maks]``.
    streker: tuple[Fraction, ...]

    @property
    def kryss(self) -> Fraction:
        """Der den andre aksen står: i 0 når 0 er med, ellers ved nærmeste kant."""
        if self.min <= 0 <= self.maks:
            return Fraction(0)
        return self.min if self.min > 0 else self.maks

    def inneholder(self, verdi: Fraction) -> bool:
        return self.min <= verdi <= self.maks

    def er_strek(self, verdi: Fraction) -> bool:
        return (verdi / self.steg).denominator == 1


def _akse(graf: Graf, a: str) -> _Akse:
    hva = "den vannrette aksen" if a == "x" else "den loddrette aksen"
    minst = _les_tall(getattr(graf, f"{a}_min"), f"/{a}_min", f"{a}_min")
    maks = _les_tall(getattr(graf, f"{a}_maks"), f"/{a}_maks", f"{a}_maks")
    steg = _les_tall(getattr(graf, f"{a}_steg"), f"/{a}_steg", f"{a}_steg")
    if steg <= 0:
        raise _feil("vindu", f"/{a}_steg", f"Steget på {hva} må være større enn null.")
    if not _endelig(steg):
        raise _feil(
            "vindu",
            f"/{a}_steg",
            f"Steget på {hva} må kunne skrives som desimaltall, for eksempel 0.5 eller 0.25.",
        )
    if minst >= maks:
        raise _feil("vindu", f"/{a}_maks", f"{a}_maks må være større enn {a}_min på {hva}.")
    if (maks - minst) / steg > MAKS_STEG:
        raise _feil(
            "vindu",
            f"/{a}_steg",
            f"Det blir {math.ceil((maks - minst) / steg)} steg på {hva}. Høyst {MAKS_STEG} "
            "går. Bruk et større steg eller et mindre vindu.",
        )
    forste = math.ceil(minst / steg)
    siste = math.floor(maks / steg)
    streker = tuple(k * steg for k in range(forste, siste + 1))
    akse = _Akse(minst, maks, steg, getattr(graf, f"{a}_navn"), streker)
    if not akse.er_strek(akse.kryss):
        # Uten 0 står den andre aksen ved kanten, og tallet der må stå ved en strek,
        # ellers ser det ut som aksen står i 0.
        kant = f"{a}_min" if minst > 0 else f"{a}_maks"
        raise _feil(
            "vindu",
            f"/{kant}",
            f"0 er ikke med på {hva}, så den andre aksen står ved {kant} = "
            f"{_norsk_eller_brok(akse.kryss)}. Da må {kant} være et multiplum av steget "
            f"{_norsk(steg)}.",
        )
    return akse


# ---------------------------------------------------------------------------
# Funksjonene og punktene
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Kurve:
    nr: int
    funksjon: Graffunksjon
    fra: Fraction
    til: Fraction
    #: Verdiene kurven tegnes fra, stigende i x.
    xs: tuple[float, ...]
    ys: tuple[float, ...]
    lesbare: tuple[tuple[Fraction, Fraction], ...]


@dataclass(frozen=True)
class _Punkt:
    nr: int
    navn: str
    x: Fraction
    y: Fraction
    tekst: str
    vis_koordinater: bool


def _x_verdi(x: Fraction) -> regning.Eksakt:
    return regning.les_verdier({VARIABEL: _uttrykk(x)})[VARIABEL]


def _kurve(nr: int, f: Graffunksjon, xa: _Akse, ya: _Akse) -> _Kurve:
    sti = f"/funksjoner/{nr}"
    hva = f"Funksjonen {f.navn}"
    fra = _les_tall(f.fra, f"{sti}/fra", f"fra for {f.navn}")
    til = _les_tall(f.til, f"{sti}/til", f"til for {f.navn}")
    if fra >= til:
        raise _feil("utenfor", f"{sti}/til", f"til må være større enn fra for {f.navn}.")
    for verdi, felt in ((fra, "fra"), (til, "til")):
        if not xa.inneholder(verdi):
            raise _feil(
                "utenfor",
                f"{sti}/{felt}",
                f"{felt} for {f.navn} er {_norsk(verdi)}, utenfor x-aksen, som går fra "
                f"{_norsk(xa.min)} til {_norsk(xa.maks)}.",
            )
    try:
        andre = sorted(funksjon.navn_i(f.uttrykk) - {VARIABEL})
    except Regnefeil as feil:
        raise _fra_regnefeil(feil, f"{sti}/uttrykk", hva) from None
    if andre:
        raise _feil(
            "uttrykk",
            f"{sti}/uttrykk",
            f"{hva} kan bare ha navnet {VARIABEL}, men har «{andre[0]}».",
        )
    try:
        funksjon.kontroller_definert(f.uttrykk, VARIABEL, fra, til)
    except Regnefeil as feil:
        raise _feil(
            "udefinert" if funksjon.er_udefinert(feil) else "uttrykk",
            f"{sti}/uttrykk",
            f"{hva} kan ikke tegnes fra {_norsk(fra)} til {_norsk(til)}: {feil.melding}",
        ) from None

    streker = {x for x in xa.streker if fra <= x <= til}
    xs = sorted({fra + (til - fra) * Fraction(i, PROVER) for i in range(PROVER + 1)} | streker)
    ys: list[float] = []
    lesbare: list[tuple[Fraction, Fraction]] = []
    for x in xs:
        try:
            if x in streker:
                brok = regning.som_brok(regning.eksakt(f.uttrykk, {VARIABEL: _x_verdi(x)}))
                if brok is not None and ya.inneholder(brok) and ya.er_strek(brok):
                    lesbare.append((x, brok))
                ys.append(float(brok) if brok is not None else _flyt(f.uttrykk, x))
            else:
                ys.append(_flyt(f.uttrykk, x))
        except Regnefeil as feil:
            hvor = f"{hva} for x = {_norsk_eller_brok(x)}"
            raise _fra_regnefeil(feil, f"{sti}/uttrykk", hvor) from None
    if not any(float(ya.min) <= y <= float(ya.maks) for y in ys):
        raise _feil(
            "utenfor",
            f"{sti}/uttrykk",
            f"Grafen til {f.navn} er ikke synlig noe sted mellom {_norsk(fra)} og "
            f"{_norsk(til)}, for y-aksen går fra {_norsk(ya.min)} til {_norsk(ya.maks)}.",
        )
    return _Kurve(nr, f, fra, til, tuple(float(x) for x in xs), tuple(ys), tuple(lesbare))


#: Antall like store steg formen leses fra (``_form``).
_FORMSTEG: Final = 8


def _form(f: Graffunksjon, fra: Fraction, til: Fraction) -> str:
    """Hvordan grafen går mellom punktene, slik eleven ser den: «en rett linje», «en vannrett
    rett linje», «en parabel» eller «en kurve».

    Avgjøres fra eksakte verdier i ``_FORMSTEG + 1`` like store steg fra ``fra`` til ``til``:
    like første differanser er en rett linje, like andre differanser en parabel. Er en verdi
    ikke rasjonal, eller kan den ikke regnes, er det en kurve.
    """
    xs = [fra + (til - fra) * Fraction(i, _FORMSTEG) for i in range(_FORMSTEG + 1)]
    ys: list[Fraction] = []
    for x in xs:
        try:
            brok = regning.som_brok(regning.eksakt(f.uttrykk, {VARIABEL: _x_verdi(x)}))
        except Regnefeil:
            return "en kurve"
        if brok is None:
            return "en kurve"
        ys.append(brok)
    # Kandidaten fra punktene bevises symbolsk: uttrykket må være likt polynomet for alle x
    # (``regning.like_for_alle``). Ellers er det en kurve, så beskrivelsen aldri sier rett linje
    # om noe som bare går gjennom de samme punktene.
    x0, x1, x2 = xs[0], xs[1], xs[2]
    y0, y1, y2 = ys[0], ys[1], ys[2]
    k = (y1 - y0) / (x1 - x0)
    linje = f"({_uttrykk(k)})*x + ({_uttrykk(y0 - k * x0)})"
    if _lik_for_alle(f.uttrykk, linje):
        return "en vannrett rett linje" if k == 0 else "en rett linje"
    # Parabelen gjennom de tre første punktene (Newtons form).
    k2 = ((y2 - y1) / (x2 - x1) - k) / (x2 - x0)
    parabel = (
        f"({_uttrykk(y0)}) + ({_uttrykk(k)})*(x - ({_uttrykk(x0)}))"
        f" + ({_uttrykk(k2)})*(x - ({_uttrykk(x0)}))*(x - ({_uttrykk(x1)}))"
    )
    if k2 != 0 and _lik_for_alle(f.uttrykk, parabel):
        return "en parabel"
    return "en kurve"


_X: Final = re.compile(r"(?<![A-Za-z_])x(?![A-Za-z_])")


def _sett_inn(uttrykk: str, verdi: str) -> str:
    return _X.sub(f"({verdi})", uttrykk)


def _er_rett_linje(f: Graffunksjon) -> bool:
    """Om funksjonen er en rett linje, bevist symbolsk: f(x) = (f(1) − f(0))·x + f(0) for alle x.
    Også med irrasjonale koeffisienter som ``sqrt(2)*x + 0.5`` (codex, ADR-172)."""
    f0 = _sett_inn(f.uttrykk, "0")
    f1 = _sett_inn(f.uttrykk, "1")
    return _lik_for_alle(f.uttrykk, f"(({f1}) - ({f0}))*x + ({f0})")


_MERKET_FUNKSJON: Final = re.compile(
    r"^\s*(?:(?P<navn>[A-Za-z])\s*\(\s*x\s*\)|y)\s*=\s*(?P<uttrykk>.+?)\s*$"
)
#: Et merke som bare er et navn, som ``\(f\)`` eller ``\(g(x)\)``.
_MERKET_NAVN: Final = re.compile(r"^\s*(?P<navn>[A-Za-z])(?:\s*\(\s*x\s*\))?\s*$")


#: Hele merket er én formel: ``\(…\)`` og ingenting utenfor.
_HEL_FORMEL: Final = re.compile(r"^\s*\\\((?P<formel>(?:(?!\\[()]).)*)\\\)\s*$", re.DOTALL)


def _merkets_funksjoner(
    f: Graffunksjon, *, i_losningen: bool = False
) -> tuple[list[str], list[str]]:
    r"""Navnene og funksjonsuttrykkene merket ved grafen viser. Hele merket er en hviteliste
    (ADR-214, sluttreview runde 2, T8): ingen merke; én formel som er et navn (``\(f\)``,
    ``\(g(x)\)``) eller en funksjon (``\(f(x) = x + 0{,}5\)``, ``\(y = 2x + 1\)``, hvert ledd i
    en likhetskjede tas med); eller, i oppgaven, en tekst uten tall og uten matematikk
    («Klasse A»), der tallkontrollen leser tekstene. Alt annet er en figurfeil, også i
    løsningsforslaget en tekst, siden ingenting leser den der."""
    navn: list[str] = []
    uttrykk: list[str] = []
    if f.merke is None:
        return navn, uttrykk
    hel = _HEL_FORMEL.match(f.merke)
    if hel is None:
        if not i_losningen and _er_ren_tekst(f.merke):
            return navn, uttrykk
        raise _feil(
            "uttrykk",
            "/merke",
            f"Merket «{f.merke}» er verken et navn som \\(f\\) eller funksjonen som "
            "\\(f(x) = 2x + 1\\). "
            + (
                "I løsningsforslaget har merket ingen tekst."
                if i_losningen
                else "En tekst i merket har ingen tall og ingen regning."
            ),
        )
    formel = hel["formel"]
    bare_navn = _MERKET_NAVN.match(formel)
    if bare_navn is not None:
        return [bare_navn["navn"]], uttrykk
    treff = _MERKET_FUNKSJON.match(formel)
    lest = None
    if treff is not None:
        try:
            lest = les_formel(treff["uttrykk"])
        except Uleselig:
            lest = None
    if treff is None or lest is None:
        raise _feil(
            "uttrykk",
            "/merke",
            f"Merket «{f.merke}» kan ikke leses som et navn eller en funksjon. Skriv det som "
            "\\(f\\) eller \\(f(x) = 2x + 1\\).",
        )
    if treff["navn"] is not None:
        navn.append(treff["navn"])
    uttrykk.extend(lest.deler)
    return navn, uttrykk


#: Et tekstmerke i oppgaven: ord av norske bokstaver, høyst fire, skilt med ett mellomrom.
_TEKSTMERKE: Final = re.compile(r"[A-Za-zÆØÅæøå]+(?: [A-Za-zÆØÅæøå]+){0,3}")


def _er_ren_tekst(merke: str) -> bool:
    """Et merke i oppgaven som bare er tekst: ingen formel, ingen regnetegn og ingen tall,
    lest med samme leser som tallkontrollen (også tallord; en artikkel som «en» er ikke et
    tall)."""
    # Codex (ADR-214): en hviteliste, ikke en liste over regnetegn. «x²» og «πx» er ikke tekst.
    if _TEKSTMERKE.fullmatch(merke.strip()) is None:
        return False
    return not any(not er_artikkel(t) for t in les_tall(merke))


def _sjekk_merker(graf: Graf, i_losningen: bool = False) -> None:
    """Merket ved en graf viser grafen (ADR-173, ADR-214): det følger hvitelisten i
    ``_merkets_funksjoner``, og hvert funksjonsuttrykk merket viser, er lik grafen for alle x.
    Navnet i merket bindes til en gitt funksjon i ``_sjekk_svar``; i oppgaven kan én funksjon være
    tegnet i biter med ulike interne navn og ett merke."""
    for nr, f in enumerate(graf.funksjoner):
        sti = f"/funksjoner/{nr}/merke"
        try:
            navn, uttrykk = _merkets_funksjoner(f, i_losningen=i_losningen)
        except Figurfeil as feil:
            raise _feil(feil.kode, sti, feil.melding) from None
        for u in uttrykk:
            if not _lik_for_alle(f.uttrykk, u):
                raise _feil(
                    "uttrykk",
                    sti,
                    f"Merket «{f.merke}» viser en annen funksjon enn grafen {f.navn}, som er "
                    f"«{f.uttrykk}». Merket og grafen må være like.",
                )


def _merket_viser_funksjonen(f: Graffunksjon) -> bool:
    """Om merket viser funksjonsuttrykket (``_sjekk_merker`` har sett at det er likt grafen)."""
    return bool(_merkets_funksjoner(f)[1])


def _lik_for_alle(uttrykk: str, polynom: str) -> bool:
    try:
        return regning.like_for_alle(uttrykk, polynom, [VARIABEL], {})
    except Regnefeil:
        return False


def _flyt(uttrykk: str, x: Fraction) -> float:
    """Verdien regnet av ``regning``, som flyttall bare til tegningen."""
    return float(regning.regn(uttrykk, {VARIABEL: _uttrykk(x)}).desimal)


def _norsk_eller_brok(verdi: Fraction) -> str:
    return _norsk(verdi) if _endelig(verdi) else f"{verdi.numerator}/{verdi.denominator}"


def _punkt(nr: int, graf: Graf, xa: _Akse, ya: _Akse) -> _Punkt:
    p = graf.punkter[nr]
    sti = f"/punkter/{nr}"
    x = _les_tall(p.x, f"{sti}/x", f"x for punktet {p.navn}")
    y = _les_tall(p.y, f"{sti}/y", f"y for punktet {p.navn}")
    for verdi, akse, felt in ((x, xa, "x"), (y, ya, "y")):
        if not akse.inneholder(verdi):
            raise _feil(
                "utenfor",
                f"{sti}/{felt}",
                f"Punktet {p.navn} har {felt} = {_norsk_eller_brok(verdi)}, utenfor vinduet, "
                f"der {felt} går fra {_norsk(akse.min)} til {_norsk(akse.maks)}.",
            )
    tekst = p.navn
    if p.vis_koordinater:
        if not (_endelig(x) and _endelig(y)):
            raise _feil(
                "uttrykk",
                sti,
                f"Koordinatene til {p.navn} skal vises, men kan ikke skrives som desimaltall. "
                "Bruk andre koordinater, eller vis dem ikke.",
            )
        tekst = p.navn + _koordinater(x, y)
    return _Punkt(nr, p.navn, x, y, tekst, p.vis_koordinater)


def _sjekk_navn(graf: Graf) -> None:
    lister = (
        ("funksjoner", "To funksjoner", [f.navn for f in graf.funksjoner]),
        ("punkter", "To punkter", [p.navn for p in graf.punkter]),
    )
    for felt, hva, navnene in lister:
        for nr, navn in enumerate(navnene):
            if navn in navnene[:nr]:
                raise _feil("navn", f"/{felt}/{nr}/navn", f"{hva} heter {navn}. Gi dem ulike navn.")


# ---------------------------------------------------------------------------
# Tekstene i figuren
# ---------------------------------------------------------------------------

_FORMEL: Final = re.compile(r"\\\((.*?)\\\)", re.DOTALL)
_PARSER: Final = MathTextParser("path")


def _mattetekst(tekst: str, sti: str) -> str:
    r"""Teksten med ``\(...\)`` som mathtext. En formel som ikke kan settes, gir ``uttrykk``."""
    deler: list[str] = []
    pos = 0
    for treff in _FORMEL.finditer(tekst):
        deler.append(_ren_tekst(tekst[pos : treff.start()], sti))
        formel = treff.group(1)
        # Desimalkomma settes som 0{,}5, så det ikke blir mellomrom etter kommaet.
        sats = re.sub(r"(?<=[0-9]),(?=[0-9])", "{,}", formel)
        if "$" in formel or not formel.strip():
            raise _feil("uttrykk", sti, f"Formelen «{formel}» i «{tekst}» kan ikke settes.")
        try:
            _PARSER.parse(f"${sats}$", dpi=72, prop=FontProperties(family="DejaVu Sans"))
        except ValueError:
            raise _feil(
                "uttrykk",
                sti,
                f"Formelen «{formel}» i «{tekst}» kan ikke settes. Bruk enkel LaTeX, "
                r"for eksempel \(f(x) = 2x + 1\).",
            ) from None
        deler.append(f"${sats}$")
        pos = treff.end()
    deler.append(_ren_tekst(tekst[pos:], sti))
    return "".join(deler)


def _ren_tekst(tekst: str, sti: str) -> str:
    if "\\(" in tekst or "\\)" in tekst:
        raise _feil("uttrykk", sti, r"\( og \) må stå i par rundt en formel.")
    return tekst.replace("$", r"\$")


# ---------------------------------------------------------------------------
# Tegningen
# ---------------------------------------------------------------------------


def _krysset(akse: _Akse, annen: _Akse) -> bool:
    """Om den andre aksen går gjennom tallet ved krysset på denne aksen."""
    return annen.min < annen.kryss


def _tallene_ved(akse: _Akse, annen: _Akse, hver: int) -> list[str]:
    """Tallene ved strekene. Tomt der den andre aksen går gjennom tallet.

    Uttynningen regnes fra krysset, så tallet der aksene møtes alltid er med.
    """
    tekster = []
    kryss = (akse.kryss / akse.steg).numerator
    for verdi in akse.streker:
        k = (verdi / akse.steg).numerator
        if verdi == akse.kryss and _krysset(akse, annen):
            tekster.append("")
        elif (k - kryss) % hver != 0:
            tekster.append("")
        else:
            tekster.append(_norsk(verdi))
    return tekster


def _hver(akse: _Akse, rute: float, *, vannrett: bool) -> int:
    """Hvor ofte det kan stå tall ved strekene uten at de går i hverandre.

    ``rute`` er avstanden mellom strekene i punkter. Bredden til et tall er
    anslått romslig: et tegn er høyst 0,7 av skriftstørrelsen.
    """
    if vannrett:
        lengst = max((len(_norsk(v)) for v in akse.streker), default=1)
        plass = lengst * 0.7 * _TALLSTORRELSE + 4
    else:
        plass = 1.3 * _TALLSTORRELSE
    for hver in _HVER:
        if hver * rute >= plass:
            return hver
    return max(_HVER)


def _boks_rundt(akse: Axes, x: float, y: float, halv: float) -> Bbox:
    px, py = akse.transData.transform((x, y))
    return Bbox.from_extents(px - halv, py - halv, px + halv, py + halv)


def _overlapper(boks: Bbox, tatt: Sequence[Bbox]) -> bool:
    return any(boks.overlaps(annen) for annen in tatt)


_Retning = tuple[int, int, Literal["left", "center", "right"], Literal["bottom", "center", "top"]]


def _retninger(avstander: Sequence[int]) -> list[_Retning]:
    """Forskyvningene som prøves, nærmest først: skrått, til siden, over og under."""
    retninger: list[_Retning] = []
    for r in avstander:
        retninger += [
            (r, r, "left", "bottom"),
            (-r, r, "right", "bottom"),
            (r, -r, "left", "top"),
            (-r, -r, "right", "top"),
            (r, 0, "left", "center"),
            (-r, 0, "right", "center"),
            (0, r, "center", "bottom"),
            (0, -r, "center", "top"),
        ]
    return retninger


def _plasser(
    akse: Axes,
    lerret: FigureCanvasAgg,
    tekst: str,
    ankere: Sequence[tuple[float, float]],
    avstander: Sequence[int],
    farge: str,
    tatt: list[Bbox],
    kurvepunkter: Sequence[tuple[float, float]],
) -> None:
    """Setter teksten der den er inne i vinduet og ikke dekker kurver, akser eller andre merker.

    Det første stedet som er fritt, brukes. Er ingen fri, brukes det som dekker
    minst, og da uten hvit bakgrunn, så ingen kurve blir skjult.
    """
    gjengiver = lerret.get_renderer()  # type: ignore[no-untyped-call]
    ramme = akse.get_window_extent(gjengiver)
    merke = akse.annotate(
        tekst,
        ankere[0],
        xytext=(0, 0),
        textcoords="offset points",
        color=farge,
        fontsize=11,
        bbox=_BAKGRUNN,
        annotation_clip=False,
        zorder=6,
    )

    def poeng(boks: Bbox) -> int:
        inne = (
            boks.x0 >= ramme.x0
            and boks.x1 <= ramme.x1
            and boks.y0 >= ramme.y0
            and boks.y1 <= ramme.y1
        )
        dekket = sum(1 for px, py in kurvepunkter if boks.contains(px, py))
        return (0 if inne else 10_000) + 1000 * sum(boks.overlaps(b) for b in tatt) + dekket

    beste: tuple[int, tuple[float, float], _Retning] | None = None
    for anker in ankere:
        for retning in _retninger(avstander):
            dx, dy, ha, va = retning
            merke.xy = anker
            merke.xyann = (dx, dy)
            merke.set_horizontalalignment(ha)
            merke.set_verticalalignment(va)
            verdi = poeng(merke.get_window_extent(gjengiver).padded(3))
            if beste is None or verdi < beste[0]:
                beste = (verdi, anker, retning)
            if verdi == 0:
                break
        if beste is not None and beste[0] == 0:
            break
    assert beste is not None
    verdi, anker, (dx, dy, ha, va) = beste
    merke.xy = anker
    merke.xyann = (dx, dy)
    merke.set_horizontalalignment(ha)
    merke.set_verticalalignment(va)
    if verdi > 0:
        merke.set_bbox(None)
    tatt.append(merke.get_window_extent(gjengiver))


def _tegn(
    xa: _Akse,
    ya: _Akse,
    kurver: Sequence[_Kurve],
    punkter: Sequence[_Punkt],
    med_png: bool = False,
) -> tuple[str, str | None, int, int]:
    """SVG-en, PNG-en når den er bedt om, og hvor ofte det står tall ved strekene på x- og
    y-aksen."""
    nx = float((xa.maks - xa.min) / xa.steg)
    ny = float((ya.maks - ya.min) / ya.steg)
    rute = min(_BREDDE / nx, _HOYDE / ny, _RUTE)
    bredde = max(nx * rute, _MINSTE_AKSE)
    hoyde = max(ny * rute, _MINSTE_AKSE)
    hver_x = _hver(xa, 72 * bredde / nx, vannrett=True)
    hver_y = _hver(ya, 72 * hoyde / ny, vannrett=False)
    marg = 0.7

    with matplotlib.rc_context(_INNSTILLINGER):
        figur = Figure(figsize=(bredde + 2 * marg, hoyde + 2 * marg), dpi=72, facecolor="white")
        lerret = FigureCanvasAgg(figur)
        akse = figur.add_axes(
            (
                marg / (bredde + 2 * marg),
                marg / (hoyde + 2 * marg),
                bredde / (bredde + 2 * marg),
                hoyde / (hoyde + 2 * marg),
            )
        )
        akse.set_facecolor("white")
        akse.set_xlim(float(xa.min), float(xa.maks))
        akse.set_ylim(float(ya.min), float(ya.maks))

        # Rutenettet og aksene.
        for x in xa.streker:
            akse.axvline(float(x), color="#c8c8c8", linewidth=0.6, zorder=1)
        for y in ya.streker:
            akse.axhline(float(y), color="#c8c8c8", linewidth=0.6, zorder=1)
        for side in ("top", "right"):
            akse.spines[side].set_visible(False)
        akse.spines["left"].set_position(("data", float(xa.kryss)))
        akse.spines["bottom"].set_position(("data", float(ya.kryss)))
        for side in ("left", "bottom"):
            akse.spines[side].set_linewidth(1.2)
            akse.spines[side].set_zorder(3)
        akse.set_xticks([float(x) for x in xa.streker], _tallene_ved(xa, ya, hver_x))
        akse.set_yticks([float(y) for y in ya.streker], _tallene_ved(ya, xa, hver_y))
        akse.tick_params(direction="inout", length=4, width=1, labelsize=_TALLSTORRELSE, zorder=3)
        # Tallene ved krysset som en akse går gjennom, står ved siden av. Når
        # begge er 0, står én 0 nede til venstre.
        skjult_x, skjult_y = _krysset(xa, ya), _krysset(ya, xa)
        kryss = (float(xa.kryss), float(ya.kryss))
        if skjult_x and skjult_y and xa.kryss == 0 and ya.kryss == 0:
            akse.annotate(
                "0",
                kryss,
                xytext=(-4, -4),
                textcoords="offset points",
                ha="right",
                va="top",
                fontsize=_TALLSTORRELSE,
            )
        else:
            if skjult_x:
                akse.annotate(
                    _norsk(xa.kryss),
                    kryss,
                    xytext=(3, -4),
                    textcoords="offset points",
                    ha="left",
                    va="top",
                    fontsize=_TALLSTORRELSE,
                )
            if skjult_y:
                akse.annotate(
                    _norsk(ya.kryss),
                    kryss,
                    xytext=(-4, 3),
                    textcoords="offset points",
                    ha="right",
                    va="bottom",
                    fontsize=_TALLSTORRELSE,
                )
        for x, y, pil in ((xa.maks, ya.kryss, ">"), (xa.kryss, ya.maks, "^")):
            akse.plot(
                [float(x)], [float(y)], marker=pil, clip_on=False, color="black", markersize=6
            )
        akse.annotate(
            _mattetekst(xa.navn, "/x_navn"),
            (float(xa.maks), float(ya.kryss)),
            xytext=(10, 0),
            textcoords="offset points",
            ha="left",
            va="center",
            fontsize=11,
            annotation_clip=False,
        )
        akse.annotate(
            _mattetekst(ya.navn, "/y_navn"),
            (float(xa.kryss), float(ya.maks)),
            xytext=(0, 10),
            textcoords="offset points",
            ha="center",
            va="bottom",
            fontsize=11,
            annotation_clip=False,
        )

        # Kurvene og punktene.
        for kurve in kurver:
            akse.plot(kurve.xs, kurve.ys, color=FARGER[kurve.nr][0], linewidth=2.2, zorder=4)
        for punkt in punkter:
            akse.plot(
                [float(punkt.x)],
                [float(punkt.y)],
                marker="o",
                markersize=6,
                color="black",
                clip_on=False,
                zorder=5,
            )

        # Merkene, der de ikke dekker noe.
        tegnet = [
            (float(px), float(py))
            for kurve in kurver
            for px, py in akse.transData.transform(list(zip(kurve.xs, kurve.ys, strict=True)))
        ]
        # Aksene og tallene ved dem dekkes heller ikke.
        for i in range(201):
            ax = float(xa.min + (xa.maks - xa.min) * Fraction(i, 200))
            ay = float(ya.min + (ya.maks - ya.min) * Fraction(i, 200))
            for px, py in akse.transData.transform([(ax, float(ya.kryss)), (float(xa.kryss), ay)]):
                tegnet.append((float(px), float(py)))
        gjengiver = lerret.get_renderer()  # type: ignore[no-untyped-call]
        tatt = [_boks_rundt(akse, float(p.x), float(p.y), 5) for p in punkter]
        tatt += [
            etikett.get_window_extent(gjengiver)
            for etikett in [*akse.get_xticklabels(), *akse.get_yticklabels()]
            if etikett.get_text()
        ]
        for punkt in punkter:
            _plasser(
                akse,
                lerret,
                punkt.tekst,
                [(float(punkt.x), float(punkt.y))],
                (5, 10),
                "black",
                tatt,
                tegnet,
            )
        for kurve in kurver:
            if kurve.funksjon.merke is None:
                continue
            synlige = [
                (x, y)
                for x, y in zip(kurve.xs, kurve.ys, strict=True)
                if float(ya.min) <= y <= float(ya.maks)
            ]
            ankere = synlige[::-16] + synlige[:1]
            _plasser(
                akse,
                lerret,
                _mattetekst(kurve.funksjon.merke, f"/funksjoner/{kurve.nr}/merke"),
                ankere,
                (6, 14, 24),
                FARGER[kurve.nr][0],
                tatt,
                tegnet,
            )

        svg, png = lagre(figur, med_png)
    return svg, png, hver_x, hver_y


#: Oppløsningen i PNG-en, som går til Word (``figur.ts``, ADR-125).
PNG_DPI: Final = 300


def lagre(figur: Figure, med_png: bool) -> tuple[str, str | None]:
    """SVG-en, og PNG-en i base64 når den er bedt om. Kalles inne i ``rc_context``."""
    buffer = io.StringIO()
    figur.savefig(
        buffer,
        format="svg",
        metadata={"Date": None},
        bbox_inches="tight",
        pad_inches=0.08,
        facecolor="white",
    )
    png = None
    if med_png:
        binaer = io.BytesIO()
        figur.savefig(
            binaer,
            format="png",
            dpi=PNG_DPI,
            metadata={"Software": None},
            bbox_inches="tight",
            pad_inches=0.08,
            facecolor="white",
        )
        png = base64.b64encode(binaer.getvalue()).decode("ascii")
    return _rens_svg(buffer.getvalue()), png


def _rens_svg(svg: str) -> str:
    """Uten DOCTYPE og metadata, som peker ut av filen."""
    svg = re.sub(r"<!DOCTYPE[^>]*>\s*", "", svg)
    svg = re.sub(r"\s*<metadata>.*?</metadata>", "", svg, flags=re.DOTALL)
    return svg


# ---------------------------------------------------------------------------
# Beskrivelsen og elevteksten
# ---------------------------------------------------------------------------


def _akse_tekst(akse: _Akse, retning: str, hver: int) -> str:
    tall = f"ved {_HVER[hver]}"
    return (
        f"Den {retning} aksen heter «{akse.navn}» og går fra {_norsk(akse.min)} til "
        f"{_norsk(akse.maks)}. Rutenettet har steg {_norsk(akse.steg)}, og tallene står {tall}."
    )


def _desimaler(verdi: Fraction) -> int:
    """Antall desimaler i et tall med endelig desimalutvikling (``_endelig``)."""
    n = 0
    while (verdi * 10**n).denominator != 1 and n < 30:
        n += 1
    return n


def _verdier_ved_strekene(kurve: _Kurve, xa: _Akse, ya: _Akse) -> list[str]:
    """Verdien til en kurve ved hver strek på x-aksen der den ikke treffer et rutenettkryss,
    innenfor y-vinduet (ADR-213, sluttreview runde 2, T5). To kurver med samme form og samme
    rutenettkryss, som x² og −x² i et lite vindu, får da ulike beskrivelser. En rett linje er
    bestemt av sine to rutenettkryss (ADR-172) og får ikke listen."""
    if "rett linje" in _form(kurve.funksjon, kurve.fra, kurve.til):
        return []
    lesbare = {x for x, _ in kurve.lesbare}
    ut: list[str] = []
    for x in xa.streker:
        if not (kurve.fra <= x <= kurve.til) or x in lesbare:
            continue
        try:
            verdi = regning.eksakt(kurve.funksjon.uttrykk, {VARIABEL: _x_verdi(x)})
            brok = regning.som_brok(verdi)
            flyt = float(brok) if brok is not None else float(verdi.verdi)
        except (Regnefeil, TypeError, ValueError):
            continue
        if not (float(ya.min) <= flyt <= float(ya.maks)):
            continue
        # Presisjon etter y-steget (codex): to desimaler mer enn steget, så verdier som er ulike
        # på streken ikke avrundes til det samme, og lange desimaler ikke blåser opp beskrivelsen.
        desimaler = _desimaler(ya.steg) + 2
        if brok is not None and _endelig(brok) and _desimaler(brok) <= desimaler:
            y = _norsk(brok)
        else:
            y = "≈ " + f"{flyt:.{desimaler}f}".replace(".", ",").replace("-", "−")
        ut.append(f"({_norsk(x)}; {y})")
    return ut


def _beskrivelse(
    xa: _Akse,
    ya: _Akse,
    kurver: Sequence[_Kurve],
    punkter: Sequence[_Punkt],
    hver_x: int,
    hver_y: int,
) -> str:
    linjer = [
        "Koordinatsystem med rutenett.",
        _akse_tekst(xa, "vannrette", hver_x),
        _akse_tekst(ya, "loddrette", hver_y),
    ]
    for kurve in kurver:
        merke = kurve.funksjon.merke
        merket = f"merket «{merke}»" if merke is not None else "uten merke"
        linje = (
            f"Graf {kurve.nr + 1} ({FARGER[kurve.nr][1]}) er {merket} og tegnet fra "
            f"{_norsk(kurve.fra)} til {_norsk(kurve.til)} på den vannrette aksen. "
            f"Den er {_form(kurve.funksjon, kurve.fra, kurve.til)}."
        )
        if kurve.lesbare:
            punktene = ", ".join(_koordinater(x, y) for x, y in kurve.lesbare)
            linje += f" Den går gjennom disse punktene der rutenettet krysser: {punktene}."
        else:
            linje += " Den går ikke gjennom noe punkt der rutenettet krysser."
        andre = _verdier_ved_strekene(kurve, xa, ya)
        if andre:
            linje += (
                " Ved de andre strekene på den vannrette aksen er verdiene: "
                + ", ".join(andre)
                + "."
            )
        linjer.append(linje)
    for punkt in punkter:
        if punkt.vis_koordinater:
            linjer.append(f"Punktet {punkt.navn} er markert med koordinatene: {punkt.tekst}.")
        elif xa.er_strek(punkt.x) and ya.er_strek(punkt.y):
            # Sluttreview 1, funn 2: eleven ser hvor punktet ligger i rutenettet, så
            # kontrolleseren får det også.
            linjer.append(
                f"Punktet {punkt.navn} er markert der rutenettet krysser i "
                f"{_koordinater(punkt.x, punkt.y)}. Koordinatene står ikke ved punktet."
            )
        else:
            # Koordinatene kan være brøker uten endelig desimalutvikling når de ikke vises.
            plass = f"({_norsk_eller_brok(punkt.x)}; {_norsk_eller_brok(punkt.y)})"
            linjer.append(
                f"Punktet {punkt.navn} er markert i {plass}, ikke der rutenettet krysser. "
                "Koordinatene står ikke ved punktet."
            )
    return "\n".join(linjer)


def _elevtekst(graf: Graf, punkter: Sequence[_Punkt]) -> list[Elevtekst]:
    tekster = [
        Elevtekst(sti="/x_navn", tekst=graf.x_navn),
        Elevtekst(sti="/y_navn", tekst=graf.y_navn),
    ]
    for nr, f in enumerate(graf.funksjoner):
        if f.merke is not None:
            tekster.append(Elevtekst(sti=f"/funksjoner/{nr}/merke", tekst=f.merke))
    for punkt in punkter:
        tekster.append(Elevtekst(sti=f"/punkter/{punkt.nr}", tekst=punkt.tekst))
    return tekster


# ---------------------------------------------------------------------------
# Figurmotor
# ---------------------------------------------------------------------------


#: Et funksjonsnavn er f, g eller h, som formelleseren reserverer som funksjonsnavn
#: (``motorer/regelmotor/formel.py``). Andre bokstaver kan være en parameter: \(a(x) = 2x + 1\)
#: og \(p(x) = 2x + 1\) kan være likninger, ikke funksjoner (codex, ADR-170).
_GITT_FUNKSJON: Final = re.compile(
    rf"^\s*(?:(?P<navn>[{''.join(sorted(FUNKSJONSNAVN))}])\s*\(\s*x\s*\)|y)\s*=\s*(?P<uttrykk>.+?)\s*$"
)


def gitte_funksjoner(tekster: Sequence[str]) -> list[tuple[str, str]]:
    r"""Funksjonene teksten gir, som ``\(f(x) = 2x + 1\)`` eller ``\(y = -x + 3\)``: navnet
    (``f``, eller ``y``) og uttrykket i uttrykksspråket. Bare formler med høyre side i x alene;
    andre hoppes over (ADR-170)."""
    ut: list[tuple[str, str]] = []
    for tekst in tekster:
        for formel in _FORMEL.findall(tekst):
            treff = _GITT_FUNKSJON.match(formel)
            if treff is None:
                continue
            try:
                lest = les_formel(treff["uttrykk"])
            except Uleselig:
                continue
            if len(lest.deler) == 1 and set(lest.bokstaver) <= {VARIABEL}:
                ut.append((treff["navn"] or "y", lest.deler[0]))
    return ut


def _sjekk_svar(graf: Graf, svar: Losningssvar) -> None:
    """Grafen i løsningsforslaget er grafen til svaret (``Losningssvar``), eksakt: hver funksjon
    er lik et svar i x eller en funksjon teksten gir (ADR-170)."""
    # ADR-211 (sluttreview runde 2, T7 og T9): et punkt i løsningsgrafen er nøyaktig koordinat-
    # paret svarene gir for samme navn; en graf viser minst én funksjon eller ett punkt, og har
    # den bare punkter, er hvert navngitt par tegnet.
    try:
        navngitt = {
            p.navn: (regning.eksakt(p.x, {}), regning.eksakt(p.y, {})) for p in svar.punkter
        }
    except Regnefeil as feil:
        raise _fra_regnefeil(feil, "/punkter", "koordinatene i svarene") from None
    for nr, p in enumerate(graf.punkter):
        par = navngitt.get(p.navn)
        x = _x_verdi(_les_tall(p.x, f"/punkter/{nr}/x", f"x for punktet {p.navn}"))
        y = _x_verdi(_les_tall(p.y, f"/punkter/{nr}/y", f"y for punktet {p.navn}"))
        if par is None or not (regning.like(x, par[0]) and regning.like(y, par[1])):
            raise _feil(
                "svar",
                f"/punkter/{nr}",
                f"Punktet {p.navn} i løsningsgrafen er ikke koordinatene svarene gir for "
                f"{p.navn}. Et punkt er nøyaktig et par av svar: ett for x og ett for y, med "
                f"«x-koordinaten til {p.navn}» og «y-koordinaten til {p.navn}» i gjelder.",
            )
    if not graf.funksjoner and not graf.punkter:
        raise _feil(
            "svar",
            "/funksjoner",
            "En graf i løsningsforslaget viser det eleven skal tegne: minst én funksjon eller ett "
            "punkt.",
        )
    if not graf.funksjoner:
        tegnet = {p.navn for p in graf.punkter}
        mangler = sorted(n for n in navngitt if n not in tegnet)
        if mangler:
            raise _feil(
                "svar",
                "/punkter",
                f"Svarene gir koordinatene til {', '.join(mangler)}, men grafen viser dem ikke.",
            )
    gitte = gitte_funksjoner(svar.tekster)
    gitt_for = {n: u for n, u in gitte}
    for nr, f in enumerate(graf.funksjoner):
        # Codex runde 2 (ADR-173): står et navn i merket som teksten gir en funksjon for, er
        # grafen den funksjonen, så de synlige navnene ikke kan byttes.
        for vist in _merkets_funksjoner(f)[0]:
            if vist in gitt_for and not _lik_for_alle(f.uttrykk, gitt_for[vist]):
                raise _feil(
                    "svar",
                    f"/funksjoner/{nr}/merke",
                    f"Grafen er merket «{f.merke}», men er ikke funksjonen {vist} teksten gir "
                    f"(«{gitt_for[vist]}»). Merk hver graf med navnet til funksjonen den viser.",
                )
        # Codex (ADR-173): en gitt funksjon gjelder grafen med samme navn; y = … gjelder alle.
        kandidater = [*svar.uttrykk, *(u for n, u in gitte if n in (f.navn, "y"))]
        lik = False
        for uttrykk in kandidater:
            try:
                lik = regning.like_for_alle(f.uttrykk, uttrykk, [VARIABEL], {})
            except Regnefeil:
                lik = False
            if lik:
                break
        if not lik and not kandidater:
            raise _feil(
                "svar",
                f"/funksjoner/{nr}",
                "Grafen i løsningsforslaget skal være grafen til svaret eller til funksjonen "
                "teksten gir, men deloppgaven har ikke et svar som er et uttrykk i x, og teksten "
                "gir ingen funksjon som \\(f(x) = …\\). Gi funksjonen i teksten eller som svar, "
                "eller ta grafen ut.",
            )
        if not lik:
            vist = ", ".join(f"«{u}»" for u in kandidater)
            raise _feil(
                "svar",
                f"/funksjoner/{nr}",
                f"Grafen i løsningsforslaget skal være grafen til svaret eller til funksjonen "
                f"teksten gir, men funksjonen {f.navn} er ikke lik noen av dem ({vist}) for alle "
                "x. Tegn den grafen.",
            )
    # ADR-211 (T9): hvert svar i x er tegnet, så grafen viser det deloppgaven ber om.
    for u in svar.uttrykk:
        if not any(_lik_for_alle(f.uttrykk, u) for f in graf.funksjoner):
            raise _feil(
                "svar",
                "/funksjoner",
                f"Svaret «{u}» er et uttrykk i x, men grafen i løsningsforslaget viser det ikke. "
                "Tegn grafen til hvert svar i x.",
            )


def tegn_graf(
    graf: Graf,
    med_png: bool = False,
    svar: Losningssvar | None = None,
    sjekk_kryss: bool = False,
) -> Tegning:
    """Tegner grafen, eller kaster ``Figurfeil``. Samme graf gir samme svar.

    ``svar`` er svarene i deloppgaven for en graf i løsningsforslaget. Er grafen ikke grafen
    til svaret (``Losningssvar``), er det ``svar``.
    """
    if len(graf.funksjoner) > MAKS_FUNKSJONER:
        raise _feil(
            "for_mange",
            "/funksjoner",
            f"Grafen har {len(graf.funksjoner)} funksjoner. Høyst {MAKS_FUNKSJONER} går.",
        )
    if len(graf.punkter) > MAKS_PUNKTER:
        raise _feil(
            "for_mange",
            "/punkter",
            f"Grafen har {len(graf.punkter)} punkter. Høyst {MAKS_PUNKTER} går.",
        )
    xa = _akse(graf, "x")
    ya = _akse(graf, "y")
    _sjekk_navn(graf)
    if svar is not None:
        _sjekk_svar(graf, svar)
    # Tekstene sjekkes før noe regnes ut, så en feil der kommer raskt.
    _mattetekst(graf.x_navn, "/x_navn")
    _mattetekst(graf.y_navn, "/y_navn")
    for nr, f in enumerate(graf.funksjoner):
        if f.merke is not None:
            _mattetekst(f.merke, f"/funksjoner/{nr}/merke")
    punkter = [_punkt(nr, graf, xa, ya) for nr in range(len(graf.punkter))]
    kurver = [_kurve(nr, f, xa, ya) for nr, f in enumerate(graf.funksjoner)]
    _sjekk_merker(graf, i_losningen=svar is not None)
    # Versjon 4 (R3, sluttreview 2, ADR-172): en rett linje går gjennom minst to punkter der
    # rutenettet krysser. Da bestemmer punktene i beskrivelsen linjen entydig; før fikk
    # kontrolleseren samme beskrivelse for x + 0,5 og −2x + 0,5. Viser merket funksjonen
    # («\(f(x) = x + 0{,}5\)»), står den i beskrivelsen, og regelen gjelder ikke. Kurver gjelder
    # den heller ikke: en eksponentialkurve kan med rette leses av omtrent (kjent mangel, ADR-172).
    # Versjon 7 (ADR-210): bare når kontrollen ber om det (``sjekk_kryss``), for grafen eleven leser
    # av i oppgaven. Grafen i løsningsforslaget går ikke til kontrolleseren og er kontrollert
    # symbolsk mot svaret eller den gitte funksjonen, og tegning etter kontrollen (figurtegneren,
    # måleapparatet) sjekker ikke på nytt. Ellers ville regelen tvunget pene tall i del 2.
    for k in kurver if sjekk_kryss else []:
        if (
            len(k.lesbare) < 2
            and _er_rett_linje(k.funksjon)
            and not _merket_viser_funksjonen(k.funksjon)
        ):
            raise _feil(
                "vindu",
                f"/funksjoner/{k.nr}",
                f"Den rette linjen {k.funksjon.navn} går gjennom {len(k.lesbare)} punkt der "
                "rutenettet krysser, innenfor vinduet. Den må gå gjennom minst to, så eleven kan "
                "lese den av. Velg funksjonen, vinduet eller steget slik at den gjør det.",
            )

    svg, png, hver_x, hver_y = _tegn(xa, ya, kurver, punkter, med_png)
    beskrivelse = _beskrivelse(xa, ya, kurver, punkter, hver_x, hver_y)
    if len(beskrivelse) > MAKS_BESKRIVELSE:
        raise _feil(
            "for_mange",
            "/funksjoner",
            "Grafene går gjennom for mange punkter der rutenettet krysser til at figuren kan "
            "beskrives. Bruk færre funksjoner, et kortere intervall eller et større steg.",
        )
    lesbare = [
        LesbartPunkt(funksjon=k.funksjon.navn, x=_uttrykk(x), y=_uttrykk(y))
        for k in kurver
        for x, y in k.lesbare
    ] + [
        # Et markert punkt uten koordinater der rutenettet krysser, kan leses av som punktene
        # på grafene (sluttreview 1, funn 2). ``funksjon`` er da navnet på punktet. Vises
        # koordinatene, står de i elevteksten.
        LesbartPunkt(funksjon=p.navn, x=_uttrykk(p.x), y=_uttrykk(p.y))
        for p in punkter
        if not p.vis_koordinater and xa.er_strek(p.x) and ya.er_strek(p.y)
    ]
    return Tegning(
        svg=svg,
        png=png,
        beskrivelse=beskrivelse,
        lesbare_punkter=lesbare,
        elevtekst=_elevtekst(graf, punkter),
    )
