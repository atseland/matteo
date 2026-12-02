r"""Tallene i elevteksten mot tallene regningen bruker (kortet ``port2-tall``).

Oppfyller ``Tallmotor`` i ``grensesnitt.py``, der reglene står («Tallene i
elevteksten»). Funksjonene ligger på modulnivå. Ingen SymPy: verdiene er
``Fraction``, og et uttrykk som ikke er et rasjonalt tall skrevet med tall og
de fire regneartene (og potens med heltallseksponent), kan ikke sammenlignes.

Det reglene ikke sier, og som er avgjort her:

- En brøk ``\frac{a}{b}`` som ikke er forklart, gir ikke funn for seg selv.
  Tallene i den sjekkes hver for seg. Kontrollen ``(3/4+1/6)/(5/8)`` forklarer
  tallene 3, 4, 1, 6, 5 og 8, ikke brøkene (andre kjøring, f1-05). Unntak (tiltak
  T12): en brøk ``a/b`` i kontrollen som er en brøk i teksten (``er_tekstbrok``)
  med samme verdi, forklarer brøken og ikke telleren og nevneren
  (``broker_i_kontrollen``).
- En verdi i ``ma_finnes`` eller ``ovrige`` som ikke kan leses som et
  rasjonalt tall, finnes ikke. En verdi i ``forklarer`` som ikke kan leses,
  forklarer ingenting.
- Tallene i et kontrolluttrykk er sifre med desimalpunktum som ikke er en del
  av et navn (``h10`` er et navn).
"""

import ast
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from fractions import Fraction
from typing import Final

from motorer.regelmotor.formel import er_enhet
from motorer.regelmotor.grensesnitt import (
    OMREGNINGSTALL,
    TALLORD,
    Tallavvik,
    Tallkrav,
    Talltreff,
)

# Tusenskille: mellomrom, hardt mellomrom, smalt hardt mellomrom, \, , "\ " og ~.
_SKILLE: Final = r"(?: |\u00a0|\u202f|\\,|\\ |~)"
_HELTALL: Final = rf"[0-9]{{1,3}}(?:{_SKILLE}[0-9]{{3}})+(?![0-9])|[0-9]+"
_DESIMAL: Final = r"(?:,|\{,\})[0-9]+"
_TALL: Final = rf"(?:{_HELTALL})(?:{_DESIMAL})?"
#: Prosent etter et tall: ``%``, ``\%``, ``\text{\%}``, ``\mathrm{\%}`` og ordet «prosent».
_PROSENT: Final = (
    r"(?:\s|\u00a0|\u202f|\\,|\\ |~)*"
    r"(?:\\%|%|\\(?:text|mathrm)\s*\{\s*(?:\\%|%|prosent)\s*\}|prosent(?![^\W\d_]))"
)
_BROK: Final = rf"\\[dt]?frac\s*\{{\s*(?P<teller>{_TALL})\s*\}}\s*\{{\s*(?P<nevner>{_TALL})\s*\}}"

#: Tierne, som kan ha en ener etter seg i samme ord: «tjuefem», «sekstito» (kort 027).
_TIERE: Final = {
    "tjue": 20,
    "tretti": 30,
    "førti": 40,
    "femti": 50,
    "seksti": 60,
    "sytti": 70,
    "åtti": 80,
    "nitti": 90,
}
_ENERE: Final = {
    "en": 1, "én": 1, "ett": 1, "to": 2, "tre": 3, "fire": 4, "fem": 5, "seks": 6,
    "sju": 7, "syv": 7, "åtte": 8, "ni": 9,
}  # fmt: skip
#: Tallord som ikke er i ``TALLORD``: tierne med ener, «hundre» og «tusen».
_STORE_TALLORD: Final = {"hundre": 100, "tusen": 1000}
#: «én» og «to» i elevteksten er ofte struktur: «to tilbud», «to etapper», «én dag» (kort 027).
#: De gir ikke ``uten_rolle``, som omregningstallene 1 og 2. Et brukt tall skrevet med feil ord
#: fanges likevel, for tallet regningen bruker, må finnes i teksten.
_STRUKTURORD: Final = frozenset({Fraction(1), Fraction(2)})
#: «en», «ett» og «ei» er også artikler. De er tall bare for regelen «finnes».
ARTIKLER: Final = frozenset({"en", "ett", "ei"})
_ORD: Final = "|".join(
    sorted(
        [
            *TALLORD,
            *_STORE_TALLORD,
            *(t + e for t in _TIERE for e in _ENERE),
            *_TIERE,
        ],
        key=len,
        reverse=True,
    )
)

_TREFF: Final = re.compile(
    rf"(?P<brok>{_BROK})"
    rf"|(?P<tall>{_TALL})(?P<prosent>{_PROSENT})?"
    rf"|(?<![^\W\d_])(?P<ord>{_ORD})(?![^\W\d_])(?P<ordprosent>\s+prosent(?![^\W\d_]))?",
    re.IGNORECASE,
)
_ETT_TALL: Final = re.compile(_TALL)
_FORMEL: Final = re.compile(r"\\\((.*?)\\\)", re.DOTALL)

#: Tallene i uttrykksspråket: sifre med desimalpunktum, ikke inne i et navn.
_UTTRYKKSTALL: Final = re.compile(r"(?<![A-Za-z0-9_.])[0-9]+(?:\.[0-9]+)?(?![A-Za-z0-9_.])")

#: Største eksponent den enkle regningen under tar, så et uttrykk ikke blir enormt.
_MAKS_EKSPONENT: Final = 64

#: Minus som fortegn: ``−`` (U+2212) eller ``-``.
_MINUS: Final = "−-"
#: Det som kan stå rett før minustegnet når det er et fortegn, og ikke et regnetegn.
_FOR_FORTEGN: Final = " \t\n\u00a0\u202f(;:,=[{|≈"


def _verdi_av_tall(tekst: str) -> Fraction:
    """Et tall slik det står i teksten, uten tusenskille og med desimalkomma."""
    rent = re.sub(_SKILLE, "", tekst).replace("{,}", ".").replace(",", ".")
    return Fraction(rent)


def _som_tekst(verdi: Fraction) -> str:
    return str(verdi)


def tallord_verdi(ord_: str) -> int | None:
    """Verdien til et tallord: «tre», «seksti», «tjuefem», «hundre». Ellers None."""
    o = ord_.lower()
    if o in TALLORD:
        return TALLORD[o]
    if o in _STORE_TALLORD:
        return _STORE_TALLORD[o]
    for tier, verdi in _TIERE.items():
        if o == tier:
            return verdi
        if o.startswith(tier) and o[len(tier) :] in _ENERE:
            return verdi + _ENERE[o[len(tier) :]]
    return None


def _negativ(tekst: str, start: int) -> bool:
    """Et minustegn rett før ``start`` som er et fortegn (``_FOR_FORTEGN`` før det)."""
    if start == 0 or tekst[start - 1] not in _MINUS:
        return False
    if start == 1:
        return True
    foran = tekst[start - 2]
    # «\(−3» og «\left(−3»: parentesen i formelstarten.
    return foran in _FOR_FORTEGN or tekst.endswith(("\\(", "\\left("), 0, start - 1)


def _etter_minus(tekst: str, start: int) -> bool:
    """Et minustegn som regnetegn rett foran ``start``, med mellomrom imellom eller ikke."""
    if _negativ(tekst, start):
        return False
    foran = tekst[:start].rstrip(" \t")
    return foran.endswith(tuple(_MINUS))


def les_tall(tekst: str) -> list[Talltreff]:
    """Alle tallene i teksten, også i formlene, i rekkefølge."""
    formler = [(m.start(), m.end()) for m in _FORMEL.finditer(tekst)]

    def i_formel(posisjon: int) -> bool:
        return any(start <= posisjon < slutt for start, slutt in formler)

    treff: list[Talltreff] = []
    for m in _TREFF.finditer(tekst):
        if m.group("brok") is not None:
            teller = _verdi_av_tall(m.group("teller"))
            nevner = _verdi_av_tall(m.group("nevner"))
            if nevner != 0:
                treff.append(
                    Talltreff(
                        tekst=m.group("brok"),
                        verdi=_som_tekst(teller / nevner),
                        start=m.start(),
                        slutt=m.end(),
                        type="brok",
                        i_formel=i_formel(m.start()),
                        negativ=_negativ(tekst, m.start()),
                    )
                )
            for navn in ("teller", "nevner"):
                treff.append(
                    Talltreff(
                        tekst=m.group(navn),
                        verdi=_som_tekst(_verdi_av_tall(m.group(navn))),
                        start=m.start(navn),
                        slutt=m.end(navn),
                        type="tall",
                        i_formel=i_formel(m.start(navn)),
                    )
                )
        elif m.group("tall") is not None:
            prosent = m.group("prosent") is not None
            treff.append(
                Talltreff(
                    tekst=m.group(0) if prosent else m.group("tall"),
                    verdi=_som_tekst(_verdi_av_tall(m.group("tall"))),
                    start=m.start(),
                    slutt=m.end(),
                    type="prosent" if prosent else "tall",
                    i_formel=i_formel(m.start()),
                    negativ=_negativ(tekst, m.start()),
                    etter_minus=_etter_minus(tekst, m.start()),
                    prosent=prosent,
                )
            )
        else:
            ord_ = m.group("ord")
            verdi = tallord_verdi(ord_)
            if verdi is None:  # pragma: no cover - mønsteret har bare tallord
                continue
            prosent = m.group("ordprosent") is not None
            treff.append(
                Talltreff(
                    tekst=m.group(0),
                    verdi=str(verdi),
                    start=m.start(),
                    slutt=m.end(),
                    type="tallord",
                    i_formel=i_formel(m.start()),
                    prosent=prosent,
                )
            )
    return treff


def er_artikkel(treff: Talltreff) -> bool:
    """«en», «ett» og «ei»: et tallord som også er en artikkel."""
    return treff.type == "tallord" and treff.tekst.lower() in ARTIKLER


def verdi_med_fortegn(treff: Talltreff) -> Fraction:
    """Verdien med fortegn. Et prosenttall er hundredeler: ``20 %`` er 1/5."""
    verdi = Fraction(treff.verdi)
    if treff.prosent:
        verdi /= 100
    return -verdi if treff.negativ else verdi


# ---------------------------------------------------------------------------
# Regnetegn utenfor formlene (kort 027)
# ---------------------------------------------------------------------------

#: Regnetegn som alltid er regning, også i løpende tekst.
_ALLTID_REGNING: Final = frozenset("=≈≠·×÷*^+<>≤≥")
#: Regnetegn som er regning bare mellom to tall eller formler: minus, bindestrek, skråstrek og
#: kolon. «x-aksen», «km/h» og «Deler på 2: \(…\)» er tekst.
_MELLOM_TALL: Final = frozenset("−-/:")
_KLOKKESLETT: Final = re.compile(r"(?<![0-9])[0-9]{1,2}:[0-9]{2}(?![0-9])")


def _formelspenn(tekst: str) -> list[tuple[int, int]]:
    spenn: list[tuple[int, int]] = []
    pos = 0
    while (apne := tekst.find("\\(", pos)) != -1:
        lukke = tekst.find("\\)", apne + 2)
        slutt = len(tekst) if lukke == -1 else lukke + 2
        spenn.append((apne, slutt))
        pos = slutt
    return spenn


def regnetegn_utenfor(tekst: str) -> list[tuple[int, str]]:
    """Regnetegn i teksten utenfor formlene, med posisjonen: regning som ingen regel leser.

    - ``= ≈ ≠ · × ÷ * ^ + < > ≤ ≥`` er alltid regning.
    - ``−``, ``-``, ``/`` og ``:`` er regning mellom to operander: et siffer eller en formel,
      med eller uten mellomrom. Minus rett foran et tall er et fortegn (``−4``), ikke regning.
      Kolon med mellomrom bare etter («Deler på 2: \\(…\\)») er tekst, og ``12:30`` er et
      klokkeslett.
    """
    spenn = _formelspenn(tekst)
    klokke = [(m.start(), m.end()) for m in _KLOKKESLETT.finditer(tekst)]

    def utenfor(i: int) -> bool:
        return not any(a <= i < b for a, b in spenn)

    def operand_for(i: int) -> bool:
        j = i - 1
        while j >= 0 and tekst[j] in " \t\u00a0\u202f":
            j -= 1
        if j < 0:
            return False
        return tekst[j].isdigit() or (j >= 1 and tekst[j - 1 : j + 1] == "\\)")

    def operand_etter(i: int) -> bool:
        j = i + 1
        while j < len(tekst) and tekst[j] in " \t\u00a0\u202f":
            j += 1
        if j >= len(tekst):
            return False
        if tekst[j] in _MINUS and j + 1 < len(tekst) and tekst[j + 1].isdigit():
            return True
        return tekst[j].isdigit() or tekst.startswith("\\(", j)

    ut: list[tuple[int, str]] = []
    for i, tegn in enumerate(tekst):
        if not utenfor(i):
            continue
        if tegn in _ALLTID_REGNING:
            ut.append((i, tegn))
            continue
        if tegn not in _MELLOM_TALL:
            continue
        if any(a <= i < b for a, b in klokke):
            continue
        if not (operand_for(i) and operand_etter(i)):
            if tegn == "−" and not (i + 1 < len(tekst) and tekst[i + 1].isdigit()):
                ut.append((i, tegn))  # U+2212 er matematikk, men ikke et fortegn her
            continue
        if tegn == ":":
            for_rom = i > 0 and tekst[i - 1] == " "
            etter_rom = i + 1 < len(tekst) and tekst[i + 1] == " "
            if etter_rom and not for_rom:
                continue  # «Deler på 2: \(…\)»
        ut.append((i, tegn))
    return ut


class _Uleselig(Exception):
    pass


class _Leser:
    """Et rasjonalt uttrykk: tall med punktum, + − * / ^, parenteser og fortegn."""

    _SYMBOL: Final = re.compile(r"\s*(?:([0-9]+(?:\.[0-9]+)?)|(.))")

    def __init__(self, tekst: str) -> None:
        self.symboler: list[str] = []
        posisjon = 0
        tekst = tekst.replace("−", "-").strip()
        while posisjon < len(tekst):
            m = self._SYMBOL.match(tekst, posisjon)
            if m is None:
                break
            posisjon = m.end()
            symbol = m.group(1) or m.group(2)
            if symbol is None:
                continue
            if symbol not in "+-*/^()" and m.group(1) is None:
                raise _Uleselig(symbol)
            self.symboler.append(symbol)
        self.n = 0

    def _neste(self) -> str | None:
        return self.symboler[self.n] if self.n < len(self.symboler) else None

    def _ta(self) -> str:
        symbol = self._neste()
        if symbol is None:
            raise _Uleselig("slutt")
        self.n += 1
        return symbol

    def les(self) -> Fraction:
        verdi = self._sum()
        if self._neste() is not None:
            raise _Uleselig("rest")
        return verdi

    def _sum(self) -> Fraction:
        verdi = self._produkt()
        while self._neste() in ("+", "-"):
            if self._ta() == "+":
                verdi += self._produkt()
            else:
                verdi -= self._produkt()
        return verdi

    def _produkt(self) -> Fraction:
        verdi = self._fortegn()
        while self._neste() in ("*", "/"):
            if self._ta() == "*":
                verdi *= self._fortegn()
            else:
                nevner = self._fortegn()
                if nevner == 0:
                    raise _Uleselig("null")
                verdi /= nevner
        return verdi

    def _fortegn(self) -> Fraction:
        if self._neste() in ("+", "-"):
            return -self._fortegn() if self._ta() == "-" else self._fortegn()
        return self._potens()

    def _potens(self) -> Fraction:
        grunntall = self._atom()
        if self._neste() == "^":
            self._ta()
            eksponent = self._fortegn()
            if eksponent.denominator != 1 or abs(eksponent) > _MAKS_EKSPONENT:
                raise _Uleselig("eksponent")
            if grunntall == 0 and eksponent < 0:
                raise _Uleselig("null")
            return grunntall ** int(eksponent)
        return grunntall

    def _atom(self) -> Fraction:
        symbol = self._ta()
        if symbol == "(":
            verdi = self._sum()
            if self._ta() != ")":
                raise _Uleselig(")")
            return verdi
        if symbol[0].isdigit():
            return Fraction(symbol)
        raise _Uleselig(symbol)


def les_verdi(uttrykk: str) -> Fraction | None:
    """Verdien til et uttrykk uten navn, eller None når det ikke er et rasjonalt tall."""
    try:
        return _Leser(uttrykk).les()
    except (_Uleselig, ValueError, ZeroDivisionError, OverflowError):
        return None


def _passer(verdi: Fraction, treff: Talltreff, hundre: bool = False) -> bool:
    """Regelen «finnes»: verdien uten fortegn mot ett treff.

    Et prosenttall er hundredeler (kort 027): «20 %» er 0,2, og «0,20 %» er 0,002. Prosenttallet
    selv (20) finnes bare for et tall som selv deles på 100 (``hundre``, kort 036), som 20 i
    ``pris*20/100``. Så kan ikke «0,20 %» bli 0,20 fordi et annet tall deles på 100.
    """
    tall = Fraction(treff.verdi)
    if treff.prosent:
        return abs(verdi) == tall / 100 or (hundre and abs(verdi) == tall)
    return abs(verdi) == tall


#: Et tall i et uttrykk som deles på 100 rett etter: ``20/100``, ``20 / (100)``.
_DELT_PAA_HUNDRE: Final = re.compile(r"\s*/\s*\(?\s*100(?![0-9.])")

#: Kalenderenheter: «én dag», «to år» er tid i oppgaven, ikke et antall regningen ganger med.
_KALENDER: Final = frozenset(
    {"dag", "dager", "dagen", "døgn", "uke", "uker", "måned", "måneder", "år", "årene", "året"}
)
#: Ord som sier at et antall regnes med: «på begge», «til sammen», «hver genser».
_FORDELING: Final = re.compile(r"\b(?:begge|til sammen|totalt|i alt|samlet)\b", re.IGNORECASE)
_HVER: Final = r"\b(?:hver|hvert|per|pr\.|à)\s+"


def _struktur(t: Talltreff, tekst: str) -> bool:
    """«én» og «to» som struktur, ikke et antall regningen trenger (kort 027, strammet i 036).

    Ordet er struktur bare når alt dette gjelder. Ellers kontrolleres det som et tall:

    - Ordet etter er ikke en enhet, unntatt kalenderenheter: «én krone ekstra» er et beløp, men
      «for én dag» og «etter to år» er tid i oppgaven.
    - Teksten sier ikke at antallet regnes med: «begge», «til sammen», «totalt», «i alt»,
      «samlet», eller «hver», «per» eller «à» foran det samme ordet («to gensere … Hver genser»).
    - Ingen pris eller mengde hører til ordet i samme setning: «to gensere til 300 kr».

    Moteksempel som slipper gjennom: «Sara kjøper to gensere. De koster 300 kr.» med en regning
    for én genser. Det er kontrollesingens sak (rapport 036).
    """
    if t.type != "tallord" or t.prosent or Fraction(t.verdi) not in _STRUKTURORD:
        return False
    etter = tekst[t.slutt :]
    ordet = re.match(r"\s+([^\W\d_]+)", etter)
    if ordet is None:
        return True
    substantiv = ordet.group(1).lower()
    if substantiv not in _KALENDER and (er_enhet(substantiv) or substantiv in ("krone", "kroner")):
        return False
    if substantiv not in _KALENDER:
        if _FORDELING.search(tekst):
            return False
        # Kort 036: «én til» (én mer), «prisen for to flasker», «halvparten av to», og «to flasker
        # koster …» er antall regningen trenger.
        if substantiv == "til":
            return False
        if re.search(r"\b(?:for|av|per|pr\.)\s+$", tekst[: t.start], re.IGNORECASE):
            return False
        setning_etter = re.split(r"[.!?;:]", etter, maxsplit=1)[0]
        if re.search(r"\b(?:koster|kostet|veier|varer|tar|bruker|trenger)\b", setning_etter):
            return False
        stamme = re.escape(substantiv[:4])
        if re.search(_HVER + stamme, tekst, re.IGNORECASE):
            return False
        setning = re.split(r"[.!?;:]", etter[ordet.end() :], maxsplit=1)[0]
        if re.search(r"\b(?:til|à|for|på)\s+[0-9]", setning[:40]):
            return False
    return True


def _passer_med_fortegn(verdi: Fraction, treff: Talltreff) -> bool:
    """Som ``_passer``, og fortegnet er det samme (kort 027): «−300 kr» er ikke 300.

    Kort 036: en negativ verdi passer også et tall bak et minustegn som regnetegn, som −2 for 2 i
    ``y = 3x - 2``. En positiv verdi passer aldri et tall med fortegn.
    """
    if not _passer(verdi, treff):
        return False
    if verdi < 0:
        return treff.negativ or treff.etter_minus
    return not treff.negativ


# ---------------------------------------------------------------------------
# Datasettet som én liste (kort 027)
# ---------------------------------------------------------------------------

#: Det som kan stå mellom to verdier i en liste: «;», «,», «og», «|» mellom tabellceller, og
#: en kort enhet foran skilletegnet («14,8 cm, 21,6 cm og …»).
_LISTESKILLE: Final = re.compile(
    r"\s*(?:[^\W\d_]{1,3}\.?|°C?|%)?\s*(?:[;,|]\s*(?:og\s+)?|og\s+)\s*", re.IGNORECASE
)
_DATASTI: Final = re.compile(r"^/data/(\d+)/(verdier|frekvenser)/\d+$")
_RADSTI: Final = re.compile(r"^(/tabeller/\d+)/rader/\d+$")
_CELLESKILLE: Final = " | "


@dataclass
class _Liste:
    sti: str
    verdier: list[Fraction]
    tekst: str


def _lister_i(sti: str, tekst: str) -> list[_Liste]:
    """De lengste rekkene av tall med bare listeskille mellom seg, med fortegn."""
    treff = [
        t
        for t in les_tall(tekst)
        if t.type in ("tall", "prosent", "brok") and not _inne_i_brok(t, tekst)
    ]
    lister: list[_Liste] = []
    for n, t in enumerate(treff):
        mellom = tekst[treff[n - 1].slutt : t.start] if n else ""
        verdi = verdi_med_fortegn(t)
        fortsetter = n > 0 and _LISTESKILLE.fullmatch(mellom.replace("−", "").replace("-", ""))
        if fortsetter and (not t.negativ or mellom.rstrip().endswith(("−", "-"))):
            lister[-1].verdier.append(verdi)
            lister[-1].tekst += mellom + t.tekst
        else:
            lister.append(_Liste(sti, [verdi], ("−" if t.negativ else "") + t.tekst))
    return lister


def tekstbrok(t: Talltreff) -> tuple[int, int] | None:
    r"""Telleren og nevneren når treffet er en brøk i teksten, ellers None.

    En brøk i teksten er ``\frac{a}{b}`` (eller ``\dfrac``, ``\tfrac``) med to heltall og en
    nevner som ikke er null (tiltak T12). Den er ett tall, og telleren og nevneren er ikke egne
    tall. ``les_tall`` lager ingen brøk med null i nevneren. ``erBareEtTall`` i
    ``harness/src/port2/kontroller/formel-i-teksten.ts`` godtar den samme brøken.
    """
    if t.type != "brok":
        return None
    m = re.fullmatch(_BROK, t.tekst)
    if m is None or not all(re.fullmatch(_HELTALL, m.group(n)) for n in ("teller", "nevner")):
        return None
    teller, nevner = _verdi_av_tall(m.group("teller")), _verdi_av_tall(m.group("nevner"))
    return int(teller), int(nevner)


def er_tekstbrok(t: Talltreff) -> bool:
    """En brøk i teksten (``tekstbrok``)."""
    return tekstbrok(t) is not None


def uten_brokdeler(treff: Sequence[Talltreff]) -> list[Talltreff]:
    """Treffene uten telleren og nevneren i en brøk i teksten (``er_tekstbrok``)."""
    spenn = [(b.start, b.slutt) for b in treff if er_tekstbrok(b)]
    return [t for t in treff if t.type != "tall" or not any(a < t.start < b for a, b in spenn)]


def _heltallskonstant(node: ast.expr) -> int | None:
    """Heltallet i en konstant. ``3.0`` er 3 (runde 4, F2): regnemotoren leser det eksakt."""
    if not isinstance(node, ast.Constant):
        return None
    if type(node.value) is int:
        return node.value
    if type(node.value) is float and node.value.is_integer():
        return int(node.value)
    return None


def broker_i_kontrollen(uttrykk: str) -> dict[int, Fraction]:
    """Tallene i kontrollen som er telleren eller nevneren i en brøk ``a/b`` av to heltall.

    Nøkkelen er tallets plass blant tallene i uttrykket (``_UTTRYKKSTALL``), og verdien er
    brøken uten fortegn. Brøken finnes i uttrykkstreet, ikke i teksten (runde 3, B6):
    ``3/(4)`` er brøken 3/4, og ``x*3/4`` er ``(x*3)/4``, som er x · 3/4. Men ``x/3/4`` er
    ``x/12``, og i ``3/4^2`` deles 3 på 16, så der er 3 og 4 egne tall. Treet er Pythons, som
    har samme presedens som kontrollspråket i regnemotoren (``regning.py``) når ``^`` er
    ``**``. Et uttrykk som ikke kan leses, har ingen brøk.
    """
    tall = list(_UTTRYKKSTALL.finditer(uttrykk))
    # Navnene blir ett og samme navn, så et navn som er et ord i Python (``del``, ``in``), ikke
    # gjør uttrykket uleselig. Tallene følges etter rekkefølgen, ikke etter plassen.
    python = re.sub(r"[A-Za-z_][A-Za-z0-9_]*", "n", uttrykk)
    python = re.sub(r"(?<![=<>!])=(?!=)", "==", python.replace("^", "**"))
    # Kontrollspråket godtar mellomrom foran og ledende nuller (``03/04``). Python gjør ikke det
    # (runde 4, F3). Nullene etter et desimaltegn og inne i et tall står.
    python = re.sub(r"(?<![0-9.])0+(?=[0-9])", "", python).strip()
    try:
        tre = ast.parse(python.replace("−", "-"), mode="eval")
    except (SyntaxError, ValueError, RecursionError):
        return {}
    konstanter = sorted(
        (n for n in ast.walk(tre) if isinstance(n, ast.Constant)),
        key=lambda n: (n.lineno, n.col_offset),
    )
    if len(konstanter) != len(tall):
        return {}
    plass = {id(n): k for k, n in enumerate(konstanter)}
    ut: dict[int, Fraction] = {}
    for node in ast.walk(tre):
        if not (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div)):
            continue
        venstre = node.left
        if isinstance(venstre, ast.BinOp) and isinstance(venstre.op, ast.Mult):
            venstre = venstre.right
        if isinstance(venstre, ast.UnaryOp) and isinstance(venstre.op, (ast.USub, ast.UAdd)):
            venstre = venstre.operand
        a, b = _heltallskonstant(venstre), _heltallskonstant(node.right)
        if a is None or b is None or b == 0:
            continue
        ut[plass[id(venstre)]] = ut[plass[id(node.right)]] = Fraction(a, b)
    return ut


def _inne_i_brok(t: Talltreff, tekst: str) -> bool:
    return t.type == "tall" and any(
        b.type == "brok" and b.start < t.start < b.slutt for b in les_tall(tekst)
    )


def _alle_lister(tekster: Sequence[tuple[str, str]]) -> list[_Liste]:
    """Listene i hver tekst, og hver kolonne i hver tabell som én liste."""
    lister: list[_Liste] = []
    kolonner: dict[tuple[str, int], _Liste] = {}
    for sti, tekst in tekster:
        lister += _lister_i(sti, tekst)
        rad = _RADSTI.match(sti)
        if rad is None:
            continue
        for k, celle in enumerate(tekst.split(_CELLESKILLE)):
            celletall = [t for t in les_tall(celle) if t.type in ("tall", "prosent", "brok")]
            if len(celletall) != 1:
                continue
            t = celletall[0]
            nokkel = (rad.group(1), k)
            kolonne = kolonner.setdefault(nokkel, _Liste(f"{rad.group(1)}/kolonne {k + 1}", [], ""))
            kolonne.verdier.append(verdi_med_fortegn(t))
            kolonne.tekst += ("; " if kolonne.tekst else "") + ("−" if t.negativ else "") + t.tekst
    return lister + list(kolonner.values())


def _datasett(ma_finnes: Sequence[Tallkrav]) -> dict[tuple[int, str], list[Fraction | None]]:
    """Verdiene og frekvensene i hvert datasett, fra stiene i ``ma_finnes``."""
    sett: dict[tuple[int, str], list[Fraction | None]] = {}
    for krav in ma_finnes:
        m = _DATASTI.match(krav.sti)
        if m is None:
            continue
        verdi = les_verdi(krav.verdi)
        sett.setdefault((int(m.group(1)), m.group(2)), []).extend([verdi] * krav.antall)
    return sett


def _datasettavvik(
    tekster: Sequence[tuple[str, str]], ma_finnes: Sequence[Tallkrav]
) -> list[Tallavvik]:
    """Hvert datasett står nøyaktig som én liste i teksten: de samme tallene like mange ganger,
    med fortegn, og ingen andre tall i listen (kort 027). En tabellkolonne er en liste.
    """
    lister = _alle_lister(tekster)
    avvik: list[Tallavvik] = []
    for (k, del_), verdier in sorted(_datasett(ma_finnes).items()):
        if any(v is None for v in verdier):
            continue  # en verdi som ikke kan leses, gir «mangler» i ``kontroller_tall``
        onsket = sorted(v for v in verdier if v is not None)
        if any(sorted(liste.verdier) == onsket for liste in lister):
            continue
        naermest = max(
            lister,
            key=lambda liste: (
                sum(min(liste.verdier.count(v), onsket.count(v)) for v in set(onsket)),
                -abs(len(liste.verdier) - len(onsket)),
            ),
            default=None,
        )
        tekst = naermest.tekst if naermest is not None else ""
        avvik.append(
            Tallavvik(
                type="mangler",
                sti=f"/data/{k}/{del_}",
                tekst=tekst or "ingen liste",
                verdi=str(len(naermest.verdier) if naermest is not None else 0),
            )
        )
    return avvik


def kontroller_tall(
    tekster: Sequence[tuple[str, str]],
    ma_finnes: Sequence[Tallkrav],
    kontrolluttrykk: Sequence[tuple[str, str]],
    forklarer: Sequence[str],
    ovrige: Sequence[str],
    kontrollenheter: Mapping[str, Sequence[str]] | None = None,
) -> list[Tallavvik]:
    """Reglene i ``grensesnitt.py``. Avvikene kommer i rekkefølgen der.

    ``kontrollenheter`` er enhetene hver kontroll regner med, etter stien til kontrollen:
    enhetene til størrelsene den bruker og enheten i svaret (tiltak T11, runde 3).
    """
    lest = [(sti, les_tall(tekst)) for sti, tekst in tekster]
    tekster_etter_sti = dict(tekster)
    alle = [t for _, treff in lest for t in treff]

    # Kort 036: prosenttallet selv (20 for «20 %») finnes bare for et tall i en kontroll som selv
    # deles på 100 (``20/100``). En verdi i ``gitt`` som deles på 100 i kontrollen, sender
    # harnesset som hundredeler (``prosent.ts``). Fritaket gjelder per tall, ikke per regning.
    # Tiltak T12: telleren og nevneren i en brøk i teksten er ikke tall en kontroll eller
    # ``gitt`` kan bruke alene. Ellers gir \frac{3}{4} tallet 3 til kontrollen 3/4/3
    # («halvparten av 3/4»), og til ``gitt.deler = 3`` (runde 3, B3).
    egne = [t for _, treff in lest for t in uten_brokdeler(treff)]

    def antall(verdi: Fraction, hundre: bool = False) -> int:
        return sum(1 for t in egne if _passer(verdi, t, hundre))

    def antall_med_fortegn(verdi: Fraction) -> int:
        return sum(1 for t in egne if _passer_med_fortegn(verdi, t))

    avvik: list[Tallavvik] = []
    # Tiltak T11, runde 3 (E1): omregningene mellom enhetene kontrollen selv regner med (10 000
    # for areal i cm² og svar i m²), ikke alle enhetene i teksten. Ellers fikk 10 000 i en
    # kontroll om kort opphav fordi en annen deloppgave regnet om cm² til m². Importeres her, så
    # regelmotoren ikke laster regnemotoren når den ikke trengs.
    from motorer.regnemotor.enheter import omregningstall_mellom

    def omregningstall(sti: str) -> frozenset[Fraction]:
        enheter = (kontrollenheter or {}).get(sti, ())
        return omregningstall_mellom(enheter, enheter)

    for krav in ma_finnes:
        verdi = les_verdi(krav.verdi)
        if verdi is None or antall_med_fortegn(verdi) < krav.antall:
            avvik.append(
                Tallavvik(type="mangler", sti=krav.sti, tekst=krav.verdi, verdi=krav.verdi)
            )
    avvik += _datasettavvik(tekster, ma_finnes)

    forklart: set[Fraction] = set()
    forklart_signert: set[Fraction] = set()
    #: Tall i en kontroll som deles på 100: prosenttallet selv forklarer «p %».
    prosenttall: set[Fraction] = set()
    for uttrykk in forklarer:
        verdi = les_verdi(uttrykk)
        if verdi is not None:
            forklart.add(abs(verdi))
            forklart_signert.add(verdi)

    # Tiltak T12: a/b i kontrollen er brøken fra teksten når teksten har \frac{a}{b} med samme
    # verdi. Da forklarer kontrollen brøken, ikke telleren og nevneren hver for seg (runde 3,
    # B4): ellers ble et annet tall 3 i teksten forklart av telleren i 3/4.
    brokverdier = {Fraction(t.verdi) for t in alle if er_tekstbrok(t)}
    for sti, uttrykk in kontrolluttrykk:
        fra_enhetene = omregningstall(sti)
        fra_tekstbrok = {
            k: brok for k, brok in broker_i_kontrollen(uttrykk).items() if brok in brokverdier
        }
        for brok in fra_tekstbrok.values():
            forklart.add(brok)
            forklart_signert.update({brok, -brok})
        for k, m in enumerate(_UTTRYKKSTALL.finditer(uttrykk)):
            if k in fra_tekstbrok:
                continue
            verdi = Fraction(m.group(0))
            forklart.add(verdi)
            # Fortegnet til et tall i kontrollen leses ikke her; formel_i_teksten og
            # svar kontrollerer det. Begge fortegn er forklart.
            forklart_signert.update({verdi, -verdi})
            delt = _DELT_PAA_HUNDRE.match(uttrykk, m.end()) is not None
            if delt:
                prosenttall.add(verdi)
            if verdi not in OMREGNINGSTALL | fra_enhetene and antall(verdi, delt) == 0:
                avvik.append(Tallavvik(type="mangler", sti=sti, tekst=m.group(0), verdi=m.group(0)))

    def er_forklart(treff: Talltreff) -> bool:
        tall = Fraction(treff.verdi)
        if treff.negativ:
            # Et negativt tall i teksten forklares bare av en negativ verdi (kort 027).
            return -tall in forklart_signert or (treff.prosent and -tall / 100 in forklart_signert)
        if treff.prosent:
            # Kort 027: prosent er hundredeler også her. «10 % planter» er ikke 10 planter.
            return tall / 100 in forklart or tall in prosenttall
        return tall in forklart

    for sti, treff in lest:
        forklarte_broker = [
            (t.start, t.slutt) for t in treff if t.type == "brok" and er_forklart(t)
        ]
        for t in treff:
            if t.type == "brok" or er_artikkel(t):
                continue
            if _struktur(t, tekster_etter_sti.get(sti, "")):
                continue
            if any(start <= t.start < slutt for start, slutt in forklarte_broker):
                continue
            if not er_forklart(t):
                avvik.append(Tallavvik(type="uten_rolle", sti=sti, tekst=t.tekst, verdi=t.verdi))

    # Regning utenfor formlene: et regnetegn ingen regel leser (kort 027). Avviket har tegnet
    # som både tekst og verdi.
    for sti, tekst in tekster:
        for _pos, tegn in regnetegn_utenfor(tekst):
            avvik.append(Tallavvik(type="uten_rolle", sti=sti, tekst=tegn, verdi=tegn))

    for k, uttrykk in enumerate(ovrige):
        verdi = les_verdi(uttrykk)
        if verdi is None or antall(verdi) == 0:
            avvik.append(
                Tallavvik(
                    type="ovrig_mangler", sti=f"/ovrige_tall/{k}", tekst=uttrykk, verdi=uttrykk
                )
            )

    return avvik
