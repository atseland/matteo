r"""Figurmotoren tegner plane figurer med mål (spor B, G2, ADR-125).

Oppfyller ``Planfigurmotor`` i ``grensesnitt.py``. Funksjonen
``tegn_planfigur`` ligger på modulnivå. Kontrakten står i
``harness/src/kontrakt/prove/figur.ts``.

Tallene
-------

- Koordinatene er uttrykk uten navn i uttrykksspråket, også irrasjonale som
  ``2*sqrt(3)``. ``regning`` regner dem. Lengder og rette vinkler sjekkes
  eksakt gjennom ``regning``. Gradtallet i en vinkel regnes med flyttall fra
  verdiene ``regning`` har regnet, fordi regnemotoren ikke har
  trigonometri. Tegningen bruker flyttall.
- Et merke er et **mål** når det, uten ``\(`` og ``\)``, er et tall med
  desimalkomma og kanskje en lengdeenhet (``4 cm``, ``2,5``), eller et tall
  med gradtegn (``60°``, ``\(60^\circ\)``). Et mål på et linjestykke må være
  lengden avrundet til desimalene i merket. Et mål i en vinkel må være
  gradtallet avrundet på samme måte. Alle lengdemål med enhet i én figur har
  samme enhet, og koordinatene er i den enheten. Andre merker (``\(x\)``,
  ``\(h\)``, ``a``) er ukjente og sjekkes ikke mot figuren. Alle merker er
  elevtekst for kontrollen ``tall``.
- En vinkel merket ``rett`` må være eksakt 90°.

Det motoren avviser
-------------------

- ``for_mange``: flere punkter, mangekanter, linjestykker, vinkler eller
  sirkler enn skjemaet tillater.
- ``navn``: to punkter med samme navn, eller et navn som ikke er et punkt.
- ``uttrykk``: en koordinat som ikke kan leses, har et navn, ikke er reell,
  eller et merke med en formel som ikke kan settes.
- ``form``: to punkter på samme sted, en mangekant med et hjørne to ganger,
  uten areal eller som krysser seg selv, et linjestykke fra et punkt til seg
  selv, en vinkel der to av punktene er like eller som er 0° eller 180°, en
  sirkel med radius null.
- ``maal``: et mål som ikke stemmer, ulike enheter, en rett vinkel som ikke er
  rett.

Tegningen
---------

Hvit bakgrunn, ingen akser og intet rutenett. Linjene har én farge, stiplede
er stiplet, mangekanter kan være lyst fylt. Rett vinkel er en liten firkant,
andre vinkler en bue [GG §10]. Navnene på punktene står utenfor figuren, og
merkene på linjestykkene ved midten, der de ikke dekker linjer eller andre
merker. Sentrum i en sirkel har en prikk. Figuren er i riktig forhold og
skaleres så den største siden er høyst 10 cm bred eller 7,6 cm høy.

Beskrivelsen sier det eleven kan lese: hvilke punktnavn som står,
mangekantene, linjestykkene med strek og merke, vinklene med merke, sirklene,
og hvilke punkter som ligger på et linjestykke eller en sirkel uten å være
endepunkt. Den har ingen koordinater og ingen lengder som ikke står i et
merke.
"""

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from fractions import Fraction
from typing import Final, Literal

import matplotlib
from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.patches import Arc, Circle, Polygon
from matplotlib.transforms import Bbox

from motorer.figurmotor.grensesnitt import (
    Elevtekst,
    Figurfeil,
    Figurfeilkode,
    Planfigur,
    Tegning,
)
from motorer.figurmotor.tegning import _INNSTILLINGER, _mattetekst, lagre
from motorer.regnemotor import funksjon, regning
from motorer.regnemotor.grensesnitt import Regnefeil

MAKS_PUNKTER: Final = 12
MAKS_MANGEKANTER: Final = 3
MAKS_LINJESTYKKER: Final = 16
MAKS_VINKLER: Final = 8
MAKS_SIRKLER: Final = 2
MAKS_BESKRIVELSE: Final = 4000

#: Linjene og fyllet.
FARGE: Final = "#1f4f9f"
FYLL: Final = "#dce8f8"
#: Største bredde og høyde for selve figuren, i tommer (10 cm og 7,6 cm).
_BREDDE: Final = 3.94
_HOYDE: Final = 3.0
#: Plass rundt figuren til navn og merker, i tommer.
_MARG: Final = 0.6
_SKRIFT: Final = 11
#: Radius i buen og siden i firkanten for en rett vinkel, i tommer.
_BUE: Final = 0.28
_FIRKANT: Final = 0.14
#: Navnene på mangekantene etter antall hjørner.
_MANGEKANT: Final = {
    3: "Trekant",
    4: "Firkant",
    5: "Femkant",
    6: "Sekskant",
    7: "Sjukant",
    8: "Åttekant",
}
_ENHETER: Final = ("mm", "cm", "dm", "km", "m")
_LENGDE: Final = re.compile(r"^(?P<tall>\d+(?:[,.]\d+)?)\s*(?P<enhet>mm|cm|dm|km|m)?$")
_GRADER: Final = re.compile(r"^(?P<tall>\d+(?:[,.]\d+)?)\s*(?:°|grader)$")


def _feil(kode: Figurfeilkode, sti: str, melding: str) -> Figurfeil:
    return Figurfeil(kode, sti, melding)


# ---------------------------------------------------------------------------
# Punktene
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Punkt:
    nr: int
    navn: str
    #: Koordinatene som uttrykk, til eksakt regning.
    x_tekst: str
    y_tekst: str
    x: float
    y: float
    vis_navn: bool


def _les_koordinat(tekst: str, sti: str, hva: str) -> float:
    try:
        if navn := sorted(funksjon.navn_i(tekst)):
            raise _feil("uttrykk", sti, f"{hva} er et tall og kan ikke ha navnet «{navn[0]}».")
        regning.eksakt(tekst, {})
        verdi = float(regning.regn(tekst, {}).desimal)
    except Regnefeil as feil:
        raise _feil("uttrykk", sti, f"{hva}: {feil.melding}") from None
    if not math.isfinite(verdi):
        raise _feil("uttrykk", sti, f"{hva} må være et reelt tall, ikke «{tekst}».")
    return verdi


def _punkter(figur: Planfigur) -> dict[str, _Punkt]:
    punkter: dict[str, _Punkt] = {}
    for nr, p in enumerate(figur.punkter):
        sti = f"/punkter/{nr}"
        if p.navn in punkter:
            raise _feil("navn", f"{sti}/navn", f"To punkter heter {p.navn}. Gi dem ulike navn.")
        x = _les_koordinat(p.x, f"{sti}/x", f"x for punktet {p.navn}")
        y = _les_koordinat(p.y, f"{sti}/y", f"y for punktet {p.navn}")
        punkter[p.navn] = _Punkt(nr, p.navn, f"({p.x})", f"({p.y})", x, y, p.vis_navn)
    return punkter


def _storrelse(punkter: dict[str, _Punkt]) -> float:
    xs = [p.x for p in punkter.values()]
    ys = [p.y for p in punkter.values()]
    return max(max(xs) - min(xs), max(ys) - min(ys), 1e-12)


def _hent(punkter: dict[str, _Punkt], navn: str, sti: str) -> _Punkt:
    if navn not in punkter:
        raise _feil("navn", sti, f"Punktet {navn} finnes ikke i punkter.")
    return punkter[navn]


# ---------------------------------------------------------------------------
# Geometrien
# ---------------------------------------------------------------------------


def _kryss(o: _Punkt, a: _Punkt, b: _Punkt) -> float:
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)


def _avstand(a: _Punkt, b: _Punkt) -> float:
    return math.hypot(b.x - a.x, b.y - a.y)


def _krysser(a: _Punkt, b: _Punkt, c: _Punkt, d: _Punkt, eps: float) -> bool:
    """Om linjestykkene AB og CD krysser eller berører hverandre."""

    def side(o: _Punkt, p: _Punkt, q: _Punkt) -> int:
        k = _kryss(o, p, q)
        return 0 if abs(k) <= eps else (1 if k > 0 else -1)

    def paa(o: _Punkt, p: _Punkt, q: _Punkt) -> bool:
        return (
            min(o.x, p.x) - eps <= q.x <= max(o.x, p.x) + eps
            and min(o.y, p.y) - eps <= q.y <= max(o.y, p.y) + eps
        )

    s1, s2, s3, s4 = side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)
    if s1 * s2 < 0 and s3 * s4 < 0:
        return True
    return (
        (s1 == 0 and paa(a, b, c))
        or (s2 == 0 and paa(a, b, d))
        or (s3 == 0 and paa(c, d, a))
        or (s4 == 0 and paa(c, d, b))
    )


def _sjekk_like_punkter(punkter: dict[str, _Punkt], eps: float) -> None:
    liste = list(punkter.values())
    for i, p in enumerate(liste):
        for q in liste[:i]:
            if _avstand(p, q) <= eps:
                raise _feil(
                    "form",
                    f"/punkter/{p.nr}",
                    f"Punktene {q.navn} og {p.navn} ligger på samme sted. Flytt det ene, "
                    "eller bruk bare ett av dem.",
                )


def _sjekk_mangekant(nr: int, hjorner: Sequence[_Punkt], eps: float) -> None:
    sti = f"/mangekanter/{nr}"
    navn = "".join(p.navn for p in hjorner)
    for i, p in enumerate(hjorner):
        if p.navn in [q.navn for q in hjorner[:i]]:
            raise _feil("form", f"{sti}/hjorner/{i}", f"Mangekanten {navn} har {p.navn} to ganger.")
    areal = 0.0
    n = len(hjorner)
    for i in range(n):
        a, b = hjorner[i], hjorner[(i + 1) % n]
        areal += a.x * b.y - b.x * a.y
    if abs(areal) / 2 <= eps:
        raise _feil("form", sti, f"Mangekanten {navn} har ikke areal: hjørnene ligger på en linje.")
    for i in range(n):
        for j in range(i + 1, n):
            if j == i + 1 or (i == 0 and j == n - 1):
                continue
            a, b = hjorner[i], hjorner[(i + 1) % n]
            c, d = hjorner[j], hjorner[(j + 1) % n]
            if _krysser(a, b, c, d, eps):
                raise _feil(
                    "form",
                    sti,
                    f"Mangekanten {navn} krysser seg selv: sidene {a.navn}{b.navn} og "
                    f"{c.navn}{d.navn} møtes. Sett hjørnene i rekkefølge rundt figuren.",
                )


# ---------------------------------------------------------------------------
# Målene
# ---------------------------------------------------------------------------


#: Greske bokstaver er ukjente, som andre bokstaver. Ikke π: det er en konstant, og et merke med π
#: kan ikke leses som mål og avvises (ADR-214, sluttreview runde 2, T6).
_GRESKE: Final = re.compile(
    r"\\(?:alpha|beta|gamma|delta|epsilon|theta|phi|varphi|psi|omega|rho|sigma|tau|mu|lambda)"
    r"(?![A-Za-z])"
)


def _ren(merke: str) -> str:
    r"""Merket slik det leses som mål: uten ``\(``, ``\)``, krøllparenteser og LaTeX for
    grader, enhet og mellomrom. Andre LaTeX-kommandoer blir ``#``, så de verken leses som tall
    eller som bokstaver."""
    t = merke.replace("\\(", " ").replace("\\)", " ")
    t = re.sub(r"\^\s*\{?\s*\\circ\s*\}?|\\circ(?![A-Za-z])|\\degree(?![A-Za-z])", "°", t)
    t = re.sub(r"\\(?:text|mathrm|textrm|mbox|operatorname)\s*\{\s*([^{}]*?)\s*\}", r" \1 ", t)
    t = t.replace("{,}", ",")
    t = re.sub(r"\\[,;:! ]|\\q?quad(?![A-Za-z])|~", " ", t)
    t = _GRESKE.sub("x", t)
    t = re.sub(r"\\[A-Za-z]+|\\.", "#", t)
    t = t.replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", t).strip()


@dataclass(frozen=True)
class _Maal:
    verdi: Fraction
    desimaler: int
    enhet: str | None
    tekst: str


def _tall(tekst: str) -> tuple[Fraction, int]:
    tekst = tekst.replace(",", ".")
    desimaler = len(tekst.split(".")[1]) if "." in tekst else 0
    return Fraction(tekst), desimaler


_UKJENT: Final = re.compile(
    r"^\\\((?P<formel>.+?)\\\)\s*(?:(?:mm|cm|dm|km|m)(?:\^?2|²|\^?3|³)?|°)?$"
)
_IKKE_I_UKJENT: Final = re.compile(r"[=:<>]|\\(?:colon|approx)(?![A-Za-z])")
#: Enheten eller gradtegnet sist i en ukjent, etter ``_ren``: ``\(h\,\mathrm{cm}\)``,
#: ``\(\alpha^\circ\)`` (codex, runde 2).
#: En lengdeenhet bare med mellomrom etter noe annet, så variabelen i \(m\) og \(2m\) står (codex).
_ENHET_SIST: Final = re.compile(r"(?:(?<=\S)\s+(?:mm|cm|dm|km|m)(?:\^?2|²|\^?3|³)?|\s*°)\s*$")


_PI: Final = re.compile(r"\\(?:var)?pi(?![A-Za-z])|π")

#: En ukjent uten formel: én bokstav, eventuelt med enhet («a», «h cm», «v»).
_BOKSTAV_UKJENT: Final = re.compile(
    r"^[A-Za-zÆØÅæøå]\s*(?:(?:mm|cm|dm|km|m)(?:\^?2|²|\^?3|³)?|°)?$"
)


#: LaTeX-kommandoene en ukjent kan ha: greske bokstaver (ikke π), regnetegn, brøk og rot,
#: mellomrom og enhetstekst.
_UKJENT_KOMMANDOER: Final = frozenset(
    {
        "alpha", "beta", "gamma", "delta", "epsilon", "theta", "phi", "varphi", "psi", "omega",
        "rho", "sigma", "tau", "mu", "lambda", "cdot", "times", "frac", "sqrt", "left", "right",
        "text", "mathrm", "textrm", "mbox", "circ", "degree", ",", ";", "!", " ", "quad", "qquad",
        "{", "}", "(", ")",
    }
)  # fmt: skip
#: Tegn som ikke hører hjemme i en ukjent etter ``_ren`` (``#`` er en tillatt kommando).
_UTENFOR_UKJENT: Final = re.compile(r"[^A-Za-z0-9 +\-−*/().,#°]")


def _er_ukjent(merke: str) -> bool:
    r"""Om et merke med tall er en ukjent: én formel som ``\(r - 1\)`` eller ``\(2x\)``,
    eventuelt med enhet etter, der hver bokstav står alene (et navn på én bokstav) og formelen
    ikke har likhetstegn, kolon, tekst eller gradtegn. ``AB: 8 cm``, ``8 centimeter``,
    ``\(AB = 8\) cm`` og ``\(v = 60^\circ\)`` er ikke ukjente (sluttreview 1, funn 1)."""
    treff = _UKJENT.match(merke.strip())
    if treff is None or _IKKE_I_UKJENT.search(treff["formel"]):
        return False
    # ADR-214 (codex runde 2): formelen er en hviteliste. Bare navngitte LaTeX-kommandoer og
    # vanlige tegn; et Unicode-tegn som ϖ, π eller ² gjør at merket ikke er en ukjent.
    if any(k not in _UKJENT_KOMMANDOER for k in re.findall(r"\\([A-Za-z]+|.)", treff["formel"])):
        return False
    # Tekst som ``\text{cm}`` og gradtegnet leses av ``_ren``; en enhet sist tas bort, og det
    # som står igjen, er bokstaver som står alene. «8 cm» i formel er et mål, ikke en ukjent,
    # fordi det leses som mål før dette.
    ren = _ENHET_SIST.sub("", _ren(treff["formel"]))
    if _UTENFOR_UKJENT.search(ren):
        return False
    ord_ = re.findall(r"[A-Za-z]+", ren)
    return bool(ord_) and all(len(o) == 1 for o in ord_)


def _maal(merke: str | None, sti: str, *, grader: bool) -> _Maal | None:
    """Målet i merket, eller ``None`` når merket er en ukjent.

    Et merke er et mål, en ukjent (``_er_ukjent``: én formel; eller én bokstav) eller en
    figurfeil, så et tall i figuren aldri står ukontrollert, heller ikke skrevet med ord
    («seks cm», R2). Versjon 2 (sluttreview 1, funn 1): før var et merke med andre
    bokstaver enn enheten alltid en ukjent, så «AB: 8 cm» slapp lengdekontrollen.
    """
    if merke is None:
        return None
    # ADR-214 (codex): π er en konstant. Et merke med π kan ikke leses som mål og er heller ingen
    # ukjent, også når det har andre bokstaver (\(2\pi + x - x\)).
    if _PI.search(merke):
        raise _feil(
            "maal",
            sti,
            f"Merket «{merke}» har π. Skriv målet som et tall med desimalkomma og "
            f"{'gradtegn' if grader else 'enhet'}, eller merk med en ukjent som \\(x\\).",
        )
    # Versjon 4 (R2, sluttreview 2, ADR-171): et merke uten sifre er ikke en ukjent uten videre.
    # «seks cm» er et mål skrevet med ord, som tallkontrollen leser som 6; det avvises, så et
    # tall i figuren aldri står ukontrollert. En ukjent i formel sjekkes først: \(2m\) er 2 · m,
    # ikke 2 meter (codex); \(8 \text{ cm}\) er fortsatt et mål.
    if _er_ukjent(merke) or _BOKSTAV_UKJENT.match(merke.strip()):
        return None
    ren = _ren(merke)
    treff = (_GRADER if grader else _LENGDE).match(ren)
    if treff is not None:
        verdi, desimaler = _tall(treff["tall"])
        enhet = None if grader else treff["enhet"]
        return _Maal(verdi, desimaler, enhet, merke)
    eksempel = "«60°»" if grader else "«4,5 cm»"
    hva = "et gradtall" if grader else "en lengde"
    raise _feil(
        "maal",
        sti,
        f"Merket «{merke}» kan ikke leses som {hva} eller som en ukjent. Skriv målet som bare et "
        f"tall med desimalkomma og {'gradtegn' if grader else 'enhet'}, for eksempel "
        f"{eksempel}, uten navn eller likhetstegn foran, eller merk med en ukjent som "
        "\\(x\\).",
    )


def _norsk(verdi: Fraction | float, desimaler: int) -> str:
    return f"{float(verdi):.{desimaler}f}".replace(".", ",").replace("-", "−")


#: Usikkerheten i et gradtall regnet med flyttall fra koordinater med ti gjeldende sifre.
_GRADUSIKKERHET: Final = 1e-6


def _gradtall_passer(grader: float, maal: _Maal) -> bool:
    """Om gradtallet avrundet til desimalene i merket kan gi merket.

    Gradtallet er regnet med flyttall. Ligger det på grensen mellom to avrundinger
    (67,5° med null desimaler), godtas begge, fordi flyttallet ikke kan avgjøre hvilken
    side det er på.
    """
    halv = 0.5 * 10.0**-maal.desimaler
    return abs(grader - float(maal.verdi)) <= halv + _GRADUSIKKERHET


def _sjekk_lengde(nr: int, a: _Punkt, b: _Punkt, maal: _Maal) -> None:
    sti = f"/linjestykker/{nr}/merke"
    uttrykk = f"sqrt(({b.x_tekst} - {a.x_tekst})^2 + ({b.y_tekst} - {a.y_tekst})^2)"
    try:
        lengde = regning.eksakt(uttrykk, {})
        stemmer = regning.avrundet(lengde, maal.desimaler) == maal.verdi
    except Regnefeil as feil:
        raise _feil("uttrykk", sti, f"Lengden av {a.navn}{b.navn}: {feil.melding}") from None
    if not stemmer:
        raise _feil(
            "maal",
            sti,
            f"{a.navn}{b.navn} er merket «{maal.tekst}», men er "
            f"{_norsk(_avstand(a, b), max(maal.desimaler, 2))} lang i figuren. Koordinatene "
            "er i enheten målene har. Rett koordinatene eller merket.",
        )


def _vinkel_grader(v: _Punkt, a: _Punkt, b: _Punkt) -> float:
    u = (a.x - v.x, a.y - v.y)
    w = (b.x - v.x, b.y - v.y)
    cos = (u[0] * w[0] + u[1] * w[1]) / (math.hypot(*u) * math.hypot(*w))
    return math.degrees(math.acos(max(-1.0, min(1.0, cos))))


def _er_rett(v: _Punkt, a: _Punkt, b: _Punkt, sti: str) -> bool:
    skalar = (
        f"({a.x_tekst} - {v.x_tekst})*({b.x_tekst} - {v.x_tekst}) + "
        f"({a.y_tekst} - {v.y_tekst})*({b.y_tekst} - {v.y_tekst})"
    )
    try:
        return regning.like(regning.eksakt(skalar, {}), regning.eksakt("0", {}))
    except Regnefeil as feil:
        raise _feil("uttrykk", sti, f"Vinkelen ved {v.navn}: {feil.melding}") from None


# ---------------------------------------------------------------------------
# Tegningen
# ---------------------------------------------------------------------------


_Ha = Literal["left", "center", "right"]
_Va = Literal["bottom", "center", "top"]


def _justering(dx: float, dy: float) -> tuple[_Ha, _Va]:
    """Teksten står på den siden forskyvningen peker mot."""
    ha: _Ha = "left" if dx > 0.35 else ("right" if dx < -0.35 else "center")
    va: _Va = "bottom" if dy > 0.35 else ("top" if dy < -0.35 else "center")
    return ha, va


def _retninger(foretrukket: tuple[float, float], antall: int = 16) -> list[tuple[float, float]]:
    """Enhetsvektorer rundt sirkelen, nærmest den foretrukne først."""
    vinkel = math.atan2(foretrukket[1], foretrukket[0])
    alle = [vinkel + 2 * math.pi * k / antall for k in range(antall)]
    alle.sort(key=lambda t: abs(math.remainder(t - vinkel, 2 * math.pi)))
    return [(math.cos(t), math.sin(t)) for t in alle]


@dataclass
class _Plassering:
    akse: Axes
    lerret: FigureCanvasAgg
    tatt: list[Bbox]
    linjer: list[tuple[float, float]]

    def plasser(
        self,
        tekst: str,
        kandidater: Sequence[tuple[tuple[float, float], tuple[float, float]]],
        farge: str = "black",
    ) -> None:
        """Setter teksten på det første stedet som ikke dekker linjer eller andre tekster.

        En kandidat er et anker i figuren og en forskyvning i punkter. Er ingen
        fri, brukes den som dekker minst.
        """
        gjengiver = self.lerret.get_renderer()  # type: ignore[no-untyped-call]
        merke = self.akse.annotate(
            tekst,
            kandidater[0][0],
            xytext=(0, 0),
            textcoords="offset points",
            color=farge,
            fontsize=_SKRIFT,
            annotation_clip=False,
            zorder=6,
        )
        beste: tuple[int, int] | None = None
        for i, (anker, (dx, dy)) in enumerate(kandidater):
            self._sett(merke, anker, dx, dy)
            boks = merke.get_window_extent(gjengiver).padded(2)
            verdi = 1000 * sum(boks.overlaps(b) for b in self.tatt) + sum(
                1 for px, py in self.linjer if boks.contains(px, py)
            )
            if beste is None or verdi < beste[0]:
                beste = (verdi, i)
            if verdi == 0:
                break
        assert beste is not None
        anker, (dx, dy) = kandidater[beste[1]]
        self._sett(merke, anker, dx, dy)
        self.tatt.append(merke.get_window_extent(gjengiver))

    @staticmethod
    def _sett(merke: object, anker: tuple[float, float], dx: float, dy: float) -> None:
        ha, va = _justering(dx, dy)
        merke.xy = anker  # type: ignore[attr-defined]
        merke.xyann = (dx, dy)  # type: ignore[attr-defined]
        merke.set_horizontalalignment(ha)  # type: ignore[attr-defined]
        merke.set_verticalalignment(va)  # type: ignore[attr-defined]


def _bort_fra(p: tuple[float, float], sentrum: tuple[float, float]) -> tuple[float, float]:
    dx, dy = p[0] - sentrum[0], p[1] - sentrum[1]
    lengde = math.hypot(dx, dy)
    return (dx / lengde, dy / lengde) if lengde > 1e-12 else (0.0, 1.0)


def _tyngdepunkt(punkter: Sequence[_Punkt]) -> tuple[float, float]:
    return (
        sum(p.x for p in punkter) / len(punkter),
        sum(p.y for p in punkter) / len(punkter),
    )


def _tegn(figur: Planfigur, punkter: dict[str, _Punkt], med_png: bool) -> tuple[str, str | None]:
    sirkler = [
        (punkter[s.sentrum], _avstand(punkter[s.sentrum], punkter[s.gjennom]), s.strek)
        for s in figur.sirkler
    ]
    xs = [p.x for p in punkter.values()] + [c.x + k * r for c, r, _ in sirkler for k in (-1, 1)]
    ys = [p.y for p in punkter.values()] + [c.y + k * r for c, r, _ in sirkler for k in (-1, 1)]
    xmin, xmaks, ymin, ymaks = min(xs), max(xs), min(ys), max(ys)
    bredde, hoyde = max(xmaks - xmin, 1e-9), max(ymaks - ymin, 1e-9)
    skala = min(_BREDDE / bredde, _HOYDE / hoyde)  # tommer per enhet
    marg = _MARG / skala

    with matplotlib.rc_context(_INNSTILLINGER):
        fig = Figure(
            figsize=(bredde * skala + 2 * _MARG, hoyde * skala + 2 * _MARG),
            dpi=72,
            facecolor="white",
        )
        lerret = FigureCanvasAgg(fig)
        akse = fig.add_axes((0, 0, 1, 1))
        akse.set_axis_off()
        akse.set_xlim(xmin - marg, xmaks + marg)
        akse.set_ylim(ymin - marg, ymaks + marg)
        akse.set_aspect("equal")

        strek = {"hel": "-", "stiplet": (0, (5, 4))}
        linjestykker: list[tuple[_Punkt, _Punkt]] = []
        for m in figur.mangekanter:
            hjorner = [punkter[n] for n in m.hjorner]
            akse.add_patch(
                Polygon(
                    [(p.x, p.y) for p in hjorner],
                    closed=True,
                    facecolor=FYLL if m.fylt else "none",
                    edgecolor=FARGE,
                    linewidth=1.8,
                    zorder=2,
                )
            )
            linjestykker += [
                (hjorner[i], hjorner[(i + 1) % len(hjorner)]) for i in range(len(hjorner))
            ]
        for ls in figur.linjestykker:
            a, b = punkter[ls.fra], punkter[ls.til]
            akse.plot(
                [a.x, b.x],
                [a.y, b.y],
                color=FARGE,
                linewidth=1.5,
                linestyle=strek[ls.strek],
                zorder=3,
            )
            linjestykker.append((a, b))
        for c, r, sirkelstrek in sirkler:
            akse.add_patch(
                Circle(
                    (c.x, c.y),
                    r,
                    fill=False,
                    edgecolor=FARGE,
                    linewidth=1.8,
                    linestyle=strek[sirkelstrek],
                    zorder=2,
                )
            )
            akse.plot([c.x], [c.y], marker="o", markersize=4, color=FARGE, zorder=4)
        endepunkter = {n for linje in _tegnede_linjer(figur) for n in linje}
        for p in punkter.values():
            if p.vis_navn and p.navn not in endepunkter:
                akse.plot([p.x], [p.y], marker="o", markersize=4, color=FARGE, zorder=4)

        # Vinklene.
        for v in figur.vinkler:
            t, a, b = punkter[v.toppunkt], punkter[v.fra], punkter[v.til]
            u = _bort_fra((a.x, a.y), (t.x, t.y))
            w = _bort_fra((b.x, b.y), (t.x, t.y))
            kortest = min(_avstand(t, a), _avstand(t, b))
            if v.rett:
                side = min(_FIRKANT / skala, 0.3 * kortest)
                hjorner_r = [
                    (t.x + side * u[0], t.y + side * u[1]),
                    (t.x + side * (u[0] + w[0]), t.y + side * (u[1] + w[1])),
                    (t.x + side * w[0], t.y + side * w[1]),
                ]
                akse.plot(*zip(*hjorner_r, strict=True), color="black", linewidth=1.0, zorder=4)
            else:
                r = min(_BUE / skala, 0.35 * kortest)
                t1 = math.degrees(math.atan2(u[1], u[0]))
                t2 = math.degrees(math.atan2(w[1], w[0]))
                # Den minste vinkelen, mot klokka fra t1 til t2.
                if (t2 - t1) % 360 > 180:
                    t1, t2 = t2, t1
                akse.add_patch(
                    Arc(
                        (t.x, t.y),
                        2 * r,
                        2 * r,
                        theta1=t1,
                        theta2=t2,
                        color="black",
                        lw=1.0,
                        zorder=4,
                    )
                )

        # Det tekstene ikke skal dekke: linjene, sirklene og buene, i punkter på skjermen.
        prover: list[tuple[float, float]] = []
        for a, b in linjestykker:
            prover += [(a.x + (b.x - a.x) * i / 40, a.y + (b.y - a.y) * i / 40) for i in range(41)]
        for c, r, _ in sirkler:
            prover += [
                (
                    c.x + r * math.cos(2 * math.pi * i / 120),
                    c.y + r * math.sin(2 * math.pi * i / 120),
                )
                for i in range(120)
            ]
        linjer = [(float(px), float(py)) for px, py in akse.transData.transform(prover)]
        plassering = _Plassering(akse, lerret, [], linjer)

        alle = list(punkter.values())
        midt = _tyngdepunkt(alle)

        # Merkene i vinklene først, så navnene og merkene på linjestykkene.
        for v in figur.vinkler:
            if v.merke is None:
                continue
            t, a, b = punkter[v.toppunkt], punkter[v.fra], punkter[v.til]
            u = _bort_fra((a.x, a.y), (t.x, t.y))
            w = _bort_fra((b.x, b.y), (t.x, t.y))
            halv = _bort_fra((u[0] + w[0], u[1] + w[1]), (0.0, 0.0))
            r = min(_BUE / skala, 0.35 * min(_avstand(t, a), _avstand(t, b)))
            anker = (t.x + r * halv[0], t.y + r * halv[1])
            kandidater = [(anker, (d * halv[0], d * halv[1])) for d in (8, 14, 22)]
            plassering.plasser(
                _mattetekst(v.merke, f"/vinkler/{figur.vinkler.index(v)}/merke"), kandidater
            )

        hjorne_av: dict[str, list[tuple[float, float]]] = {}
        for m in figur.mangekanter:
            sentrum = _tyngdepunkt([punkter[n] for n in m.hjorner])
            for n in m.hjorner:
                hjorne_av.setdefault(n, []).append(sentrum)
        for p in alle:
            if not p.vis_navn:
                continue
            sentre = hjorne_av.get(p.navn, [midt])
            sx = sum(s[0] for s in sentre) / len(sentre)
            sy = sum(s[1] for s in sentre) / len(sentre)
            retning = _bort_fra((p.x, p.y), (sx, sy))
            kandidater = [
                ((p.x, p.y), (d * rx, d * ry)) for d in (6, 11) for rx, ry in _retninger(retning)
            ]
            plassering.plasser(p.navn, kandidater)

        sider = {
            frozenset((m.hjorner[i], m.hjorner[(i + 1) % len(m.hjorner)])): _tyngdepunkt(
                [punkter[n] for n in m.hjorner]
            )
            for m in figur.mangekanter
            for i in range(len(m.hjorner))
        }
        for nr, ls in enumerate(figur.linjestykker):
            if ls.merke is None:
                continue
            a, b = punkter[ls.fra], punkter[ls.til]
            lengde = _avstand(a, b)
            normal = (-(b.y - a.y) / lengde, (b.x - a.x) / lengde)
            sentrum = sider.get(frozenset((ls.fra, ls.til)), midt)
            m0 = ((a.x + b.x) / 2, (a.y + b.y) / 2)
            if (m0[0] - sentrum[0]) * normal[0] + (m0[1] - sentrum[1]) * normal[1] < 0:
                normal = (-normal[0], -normal[1])
            kandidater = []
            for andel in (0.5, 0.35, 0.65):
                anker = (a.x + (b.x - a.x) * andel, a.y + (b.y - a.y) * andel)
                for side in (1, -1):
                    for d in (5, 10):
                        kandidater.append((anker, (side * d * normal[0], side * d * normal[1])))
            plassering.plasser(_mattetekst(ls.merke, f"/linjestykker/{nr}/merke"), kandidater)

        return lagre(fig, med_png)


# ---------------------------------------------------------------------------
# Beskrivelsen og elevteksten
# ---------------------------------------------------------------------------


def _tegnede_linjer(figur: Planfigur) -> list[tuple[str, str]]:
    """Sidene i mangekantene og linjestykkene, som par av punktnavn."""
    linjer = [
        (m.hjorner[i], m.hjorner[(i + 1) % len(m.hjorner)])
        for m in figur.mangekanter
        for i in range(len(m.hjorner))
    ]
    return linjer + [(ls.fra, ls.til) for ls in figur.linjestykker]


def _paa_stykket(a: _Punkt, b: _Punkt, p: _Punkt, eps: float) -> bool:
    """Om ``p`` ligger på linjestykket AB, endepunktene med."""
    return (
        abs(_kryss(a, b, p)) <= eps * _avstand(a, b)
        and min(a.x, b.x) - eps <= p.x <= max(a.x, b.x) + eps
        and min(a.y, b.y) - eps <= p.y <= max(a.y, b.y) + eps
    )


def _synlige(figur: Planfigur, punkter: dict[str, _Punkt]) -> set[str]:
    """Punktene eleven kan se: med navn i figuren, endepunkt på en tegnet linje, eller sentrum."""
    synlige = {p.navn for p in punkter.values() if p.vis_navn}
    synlige |= {n for linje in _tegnede_linjer(figur) for n in linje}
    synlige |= {s.sentrum for s in figur.sirkler}
    return synlige


def _ligger_paa(figur: Planfigur, punkter: dict[str, _Punkt], eps: float) -> list[str]:
    """Synlige punkter som ligger på et linjestykke, en side eller en sirkel uten å være
    endepunkt. Et punkt eleven ikke kan se, nevnes ikke."""
    synlige = _synlige(figur, punkter)
    linjer: dict[frozenset[str], tuple[str, str, str]] = {}
    for m in figur.mangekanter:
        for i in range(len(m.hjorner)):
            a, b = m.hjorner[i], m.hjorner[(i + 1) % len(m.hjorner)]
            linjer.setdefault(frozenset((a, b)), (a, b, f"siden {a}{b}"))
    for ls in figur.linjestykker:
        linjer.setdefault(
            frozenset((ls.fra, ls.til)), (ls.fra, ls.til, f"linjestykket {ls.fra}{ls.til}")
        )
    setninger: list[str] = []
    for p in punkter.values():
        if p.navn not in synlige:
            continue
        steder: list[str] = []
        for a_navn, b_navn, hva in linjer.values():
            if p.navn in (a_navn, b_navn):
                continue
            if _paa_stykket(punkter[a_navn], punkter[b_navn], p, eps):
                if hva not in steder:
                    steder.append(hva)
        for s in figur.sirkler:
            if p.navn in (s.sentrum, s.gjennom):
                continue
            c = punkter[s.sentrum]
            if abs(_avstand(c, p) - _avstand(c, punkter[s.gjennom])) <= eps:
                steder.append(f"sirkelen med sentrum {s.sentrum}")
        if steder:
            setninger.append(f"Punktet {p.navn} ligger på {' og på '.join(steder)}.")
    return setninger


def _beskrivelse(figur: Planfigur, punkter: dict[str, _Punkt], eps: float) -> str:
    linjer = ["Plan figur uten koordinatsystem."]
    viste = [p.navn for p in punkter.values() if p.vis_navn]
    if len(viste) == len(punkter):
        linjer.append(f"Navnene på punktene står i figuren: {', '.join(viste)}.")
    elif viste:
        linjer.append(
            f"Bare disse punktnavnene står i figuren: {', '.join(viste)}. De andre navnene "
            "brukes bare i denne beskrivelsen."
        )
    else:
        linjer.append("Ingen punktnavn står i figuren. Navnene brukes bare i denne beskrivelsen.")
    for m in figur.mangekanter:
        fylt = ", fylt med lys farge" if m.fylt else ""
        linjer.append(f"{_MANGEKANT[len(m.hjorner)]} {''.join(m.hjorner)} er tegnet{fylt}.")
    for ls in figur.linjestykker:
        strek = "hel strek" if ls.strek == "hel" else "stiplet strek"
        merke = f"merket «{ls.merke}»" if ls.merke is not None else "uten merke"
        linjer.append(f"Linjestykket {ls.fra}{ls.til} er tegnet med {strek} og er {merke}.")
    for v in figur.vinkler:
        hvor = f"Vinkelen ved {v.toppunkt}, mellom {v.toppunkt}{v.fra} og {v.toppunkt}{v.til},"
        if v.rett:
            tillegg = f" og «{v.merke}»" if v.merke is not None else ""
            linjer.append(f"{hvor} er merket som rett vinkel med en liten firkant{tillegg}.")
        elif v.merke is not None:
            linjer.append(f"{hvor} er merket med en bue og «{v.merke}».")
        else:
            linjer.append(f"{hvor} er merket med en bue uten tekst.")
    for s in figur.sirkler:
        strek = "hel strek" if s.strek == "hel" else "stiplet strek"
        linjer.append(
            f"En sirkel med sentrum {s.sentrum} går gjennom {s.gjennom}, tegnet med {strek}. "
            "Sentrum er merket med en prikk."
        )
    linjer += _ligger_paa(figur, punkter, eps)
    return "\n".join(linjer)


def _elevtekst(figur: Planfigur) -> list[Elevtekst]:
    tekster = [
        Elevtekst(sti=f"/linjestykker/{nr}/merke", tekst=ls.merke)
        for nr, ls in enumerate(figur.linjestykker)
        if ls.merke is not None
    ]
    tekster += [
        Elevtekst(sti=f"/vinkler/{nr}/merke", tekst=v.merke)
        for nr, v in enumerate(figur.vinkler)
        if v.merke is not None
    ]
    return tekster


# ---------------------------------------------------------------------------
# Figurmotoren
# ---------------------------------------------------------------------------


def _sjekk_antall(figur: Planfigur) -> None:
    for felt, antall, maks in (
        ("punkter", len(figur.punkter), MAKS_PUNKTER),
        ("mangekanter", len(figur.mangekanter), MAKS_MANGEKANTER),
        ("linjestykker", len(figur.linjestykker), MAKS_LINJESTYKKER),
        ("vinkler", len(figur.vinkler), MAKS_VINKLER),
        ("sirkler", len(figur.sirkler), MAKS_SIRKLER),
    ):
        if antall > maks:
            raise _feil("for_mange", f"/{felt}", f"Figuren har {antall} {felt}. Høyst {maks} går.")


def _sjekk_merker(figur: Planfigur) -> None:
    for nr, ls in enumerate(figur.linjestykker):
        if ls.merke is not None:
            _mattetekst(ls.merke, f"/linjestykker/{nr}/merke")
    for nr, v in enumerate(figur.vinkler):
        if v.merke is not None:
            _mattetekst(v.merke, f"/vinkler/{nr}/merke")


def _sjekk_enhet(figur: Planfigur) -> None:
    enheter: dict[str, int] = {}
    for nr, ls in enumerate(figur.linjestykker):
        maal = _maal(ls.merke, f"/linjestykker/{nr}/merke", grader=False)
        if maal is not None and maal.enhet is not None:
            enheter.setdefault(maal.enhet, nr)
    if len(enheter) > 1:
        navn = sorted(enheter)
        raise _feil(
            "maal",
            f"/linjestykker/{max(enheter.values())}/merke",
            f"Målene i figuren har ulike enheter ({', '.join(navn)}). Bruk samme enhet i alle "
            "målene i én figur, og koordinatene i den enheten.",
        )


def tegn_planfigur(figur: Planfigur, med_png: bool = False) -> Tegning:
    """Tegner figuren, eller kaster ``Figurfeil``. Samme figur gir samme svar."""
    _sjekk_antall(figur)
    _sjekk_merker(figur)
    punkter = _punkter(figur)
    eps = 1e-8 * _storrelse(punkter)
    _sjekk_like_punkter(punkter, eps)

    for nr, m in enumerate(figur.mangekanter):
        hjorner = [
            _hent(punkter, n, f"/mangekanter/{nr}/hjorner/{i}") for i, n in enumerate(m.hjorner)
        ]
        _sjekk_mangekant(nr, hjorner, eps * _storrelse(punkter))
    for nr, ls in enumerate(figur.linjestykker):
        a = _hent(punkter, ls.fra, f"/linjestykker/{nr}/fra")
        b = _hent(punkter, ls.til, f"/linjestykker/{nr}/til")
        if a.navn == b.navn:
            raise _feil(
                "form", f"/linjestykker/{nr}", f"Linjestykket går fra {a.navn} til seg selv."
            )
    for nr, s in enumerate(figur.sirkler):
        c = _hent(punkter, s.sentrum, f"/sirkler/{nr}/sentrum")
        g = _hent(punkter, s.gjennom, f"/sirkler/{nr}/gjennom")
        if c.navn == g.navn:
            raise _feil(
                "form",
                f"/sirkler/{nr}",
                f"Sirkelen med sentrum {c.navn} går gjennom sentrum og har radius null.",
            )
    for nr, v in enumerate(figur.vinkler):
        sti = f"/vinkler/{nr}"
        t = _hent(punkter, v.toppunkt, f"{sti}/toppunkt")
        a = _hent(punkter, v.fra, f"{sti}/fra")
        b = _hent(punkter, v.til, f"{sti}/til")
        if len({t.navn, a.navn, b.navn}) < 3:
            raise _feil(
                "form", sti, "En vinkel trenger tre ulike punkter: toppunktet og ett på hver side."
            )
        if abs(_kryss(t, a, b)) <= eps * _avstand(t, a) * _avstand(t, b) / _storrelse(punkter):
            raise _feil(
                "form",
                sti,
                f"Vinkelen ved {t.navn} mellom {t.navn}{a.navn} og {t.navn}{b.navn} er 0° eller "
                "180° og kan ikke merkes.",
            )
        for felt, p in (("fra", a), ("til", b)):
            if not any(
                _paa_stykket(punkter[u], punkter[w], t, eps)
                and _paa_stykket(punkter[u], punkter[w], p, eps)
                for u, w in _tegnede_linjer(figur)
            ):
                raise _feil(
                    "form",
                    f"{sti}/{felt}",
                    f"Vinkelen ved {t.navn} er merket, men linjen fra {t.navn} mot {p.navn} er "
                    "ikke tegnet. Legg den til i linjestykker eller i en mangekant.",
                )

    # Målene.
    _sjekk_enhet(figur)
    for nr, ls in enumerate(figur.linjestykker):
        maal = _maal(ls.merke, f"/linjestykker/{nr}/merke", grader=False)
        if maal is not None:
            _sjekk_lengde(nr, punkter[ls.fra], punkter[ls.til], maal)
    for nr, v in enumerate(figur.vinkler):
        sti = f"/vinkler/{nr}"
        t, a, b = punkter[v.toppunkt], punkter[v.fra], punkter[v.til]
        grader = _vinkel_grader(t, a, b)
        if v.rett and not _er_rett(t, a, b, sti):
            raise _feil(
                "maal",
                f"{sti}/rett",
                f"Vinkelen ved {t.navn} er merket som rett, men er {_norsk(grader, 1)}° i "
                "figuren. Rett koordinatene, eller merk den ikke som rett.",
            )
        maal = _maal(v.merke, f"{sti}/merke", grader=True)
        if maal is not None and not _gradtall_passer(grader, maal):
            raise _feil(
                "maal",
                f"{sti}/merke",
                f"Vinkelen ved {t.navn} er merket «{maal.tekst}», men er "
                f"{_norsk(grader, max(maal.desimaler, 1))}° i figuren. Rett koordinatene eller "
                "merket.",
            )

    svg, png = _tegn(figur, punkter, med_png)
    beskrivelse = _beskrivelse(figur, punkter, eps)
    if len(beskrivelse) > MAKS_BESKRIVELSE:
        raise _feil(
            "for_mange",
            "/linjestykker",
            "Figuren har for mange deler til at den kan beskrives. Bruk færre linjestykker "
            "og vinkler.",
        )
    return Tegning(
        svg=svg,
        png=png,
        beskrivelse=beskrivelse,
        lesbare_punkter=[],
        elevtekst=_elevtekst(figur),
    )
