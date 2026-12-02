"""Funksjoner av én variabel: navnene og definisjonsmengden (kortet ``figurmotor-graf``).

Figurmotoren tegner en funksjon fra ``fra`` til ``til`` og må vite at den er
definert og reell i hele intervallet før den tegner, ellers kan grafen vise
noe som ikke finnes. ``regning`` kan bare regne med ``x`` satt til et tall.
Denne modulen avgjør spørsmålet for alle ``x`` på en gang, med SymPy, og er
derfor ført i ``TILLATT`` i ``test_motorgrensen.py``.

Verdiene figuren viser, regnes ikke her. De regnes av ``regning`` med ``x``
satt inn, så en graf og løsningsforslaget regner med de samme reglene.

Slik avgjøres det
-----------------

Uttrykket leses av leseren i ``regning``. Hver node som må ha en betingelse,
gir den mens treet bygges, før SymPy forenkler noe bort (``x/x`` er ikke
definert i 0, selv om SymPy gjør det til 1):

- deling og negativ eksponent: nevneren er ikke null;
- ``sqrt``, ``root`` med partall og brøkeksponent med partall i nevneren:
  grunntallet er ikke negativt (positivt når eksponenten er negativ);
- ``x`` i en eksponent: grunntallet er et positivt tall.

Et ledd uten ``x`` regnes av ``regning`` med de vanlige kontrollene. Hver
betingelse sjekkes i det lukkede intervallet med ``solveset``. Gir den noe
annet enn en tom mengde, en endelig mengde, et intervall eller en union av
dem, er det ikke avgjort, og svaret er en feil, aldri et gjett.
"""

from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Final, Literal

import sympy

from motorer.regnemotor import regning
from motorer.regnemotor.grensesnitt import Regnefeil
from motorer.regnemotor.regning import (
    _Funksjon,
    _les_uttrykk,
    _Motsatt,
    _Navn,
    _navn_i,
    _Node,
    _Potens,
    _Regning,
    _tidsgrense,
    _Udefinert,
)

#: Et SymPy-uttrykk. mypy ser ikke inn i SymPy (ADR-055).
Sym = Any

Slag = Literal["ikke_null", "ikke_negativ", "positiv"]

_GRUNN: Final[dict[Slag, str]] = {
    "ikke_null": "det blir deling på null",
    "ikke_negativ": "det blir rot av et negativt tall",
    "positiv": "det blir rot av et negativt tall eller deling på null",
}


class IkkeDefinert(Regnefeil):
    """Det er avgjort at funksjonen ikke er definert og reell i hele intervallet."""

    def __init__(self, melding: str) -> None:
        super().__init__("ikke_tall", melding)


def er_udefinert(feil: Regnefeil) -> bool:
    """Om feilen sier at en verdi avgjort ikke finnes (deling på null, ikke reell).

    Sant for ``IkkeDefinert`` og for ``regning`` sin feil for deling på null
    og tall som ikke er reelle. Usant når noe ikke kunne avgjøres.
    """
    return isinstance(feil, IkkeDefinert | _Udefinert)


def navn_i(uttrykk: str) -> frozenset[str]:
    """Navnene i uttrykket. Leser uttrykket uten å regne noe.

    Kaster ``Regnefeil`` med koden ``uttrykk`` når uttrykket ikke kan leses,
    også for ``__`` og ord som ikke er tillatt.
    """
    return frozenset(_navn_i(_les_uttrykk(uttrykk)))


@dataclass(frozen=True)
class _Betingelse:
    slag: Slag
    uttrykk: Sym


class _Bygger:
    """Bygger SymPy-uttrykket med variabelen som symbol og samler betingelsene."""

    def __init__(self, variabel: str) -> None:
        self.variabel = variabel
        self.x = sympy.Symbol(variabel, real=True)
        self.betingelser: list[_Betingelse] = []

    def _krev(self, slag: Slag, uttrykk: Sym) -> None:
        self.betingelser.append(_Betingelse(slag, uttrykk))

    def _har_x(self, node: _Node) -> bool:
        return self.variabel in _navn_i(node)

    def bygg(self, node: _Node) -> Sym:
        if not self._har_x(node):
            # Uten variabelen: regnes som ellers, med alle kontrollene i regning.
            return regning._bygg(node, {})
        match node:
            case _Navn():
                return self.x
            case _Motsatt(ledd):
                return -self.bygg(ledd)
            case _Regning(tegn, venstre, hoyre):
                return self._regning(tegn, self.bygg(venstre), self.bygg(hoyre))
            case _Potens(grunntall, eksponent):
                return self._potens(grunntall, eksponent)
            case _Funksjon("sqrt", (argument,)):
                a = self.bygg(argument)
                self._krev("ikke_negativ", a)
                return sympy.sqrt(a)
            case _Funksjon("abs", (argument,)):
                return sympy.Abs(self.bygg(argument))
            case _Funksjon(("floor" | "ceil") as navn, (argument,)):
                a = self.bygg(argument)
                if self._har_x(argument) or a.free_symbols:
                    raise Regnefeil(
                        "uttrykk", f"{navn} kan bare stå rundt et tall, ikke en bokstav."
                    )
                return regning._heltall(navn, a)
            case _Funksjon("root", (radikand, indeks)):
                return self._rot(radikand, indeks)
            case _:  # pragma: no cover - leseren lager ikke andre noder med navn
                raise Regnefeil("uttrykk", "Uttrykket kan ikke regnes.")

    def _regning(self, tegn: str, a: Sym, b: Sym) -> Sym:
        if tegn == "+":
            return a + b
        if tegn == "-":
            return a - b
        if tegn == "*":
            return a * b
        if self.x in b.free_symbols:
            self._krev("ikke_null", b)
        elif regning._er_null(b):
            raise _Udefinert("Deling på null.")
        return a / b

    def _potens(self, grunntall: _Node, eksponent: _Node) -> Sym:
        v = self.variabel
        if self._har_x(eksponent):
            if self._har_x(grunntall):
                raise Regnefeil(
                    "uttrykk",
                    f"Figurmotoren tegner ikke potenser der {v} står både i grunntallet "
                    "og i eksponenten.",
                )
            a = regning._bygg(grunntall, {})
            if regning._fortegn(a) <= 0:
                raise IkkeDefinert(
                    f"Når {v} står i eksponenten, må grunntallet være et positivt tall. "
                    "Ellers er potensen ikke et reelt tall for alle verdier."
                )
            return a ** self.bygg(eksponent)
        a = self.bygg(grunntall)
        b = regning._bygg(eksponent, {})
        if regning._fortegn(regning._absoluttverdi(b) - regning.MAKS_EKSPONENT) > 0:
            raise Regnefeil(
                "uttrykk", f"En eksponent kan ikke være større enn {regning.MAKS_EKSPONENT}."
            )
        negativ = regning._fortegn(b) < 0
        if b.is_Integer:
            if negativ:
                self._krev("ikke_null", a)
            return a**b
        if b.is_Rational and int(b.q) % 2 == 1:
            # Oddetall i nevneren gir ett reelt svar også for et negativt
            # grunntall, som i regning: (-8)^(2/3) = 4 og (-8)^(1/3) = -2.
            if negativ:
                self._krev("ikke_null", a)
            storrelse = sympy.Abs(a) ** b
            return storrelse if int(b.p) % 2 == 0 else sympy.sign(a) * storrelse
        self._krev("positiv" if negativ else "ikke_negativ", a)
        return a**b

    def _rot(self, radikand: _Node, indeks: _Node) -> Sym:
        if self._har_x(indeks):
            raise Regnefeil("uttrykk", "I root(x, n) er n et helt tall som er minst 2.")
        n = regning._bygg(indeks, {})
        if not (n.is_Integer and int(n) >= 2):
            raise Regnefeil("uttrykk", "I root(x, n) er n et helt tall som er minst 2.")
        if int(n) > regning.MAKS_EKSPONENT:
            raise Regnefeil(
                "uttrykk", f"I root(x, n) kan n ikke være større enn {regning.MAKS_EKSPONENT}."
            )
        a = self.bygg(radikand)
        if int(n) % 2 == 1:
            return sympy.real_root(a, n)
        self._krev("ikke_negativ", a)
        return sympy.root(a, n)


def _vis_tall(verdi: Sym) -> str:
    """Et tall i en melding: eksakt med desimalkomma, ellers omtrent."""
    if verdi.is_Rational:
        return regning.vis(regning.Eksakt(verdi)).replace("-", "−")
    tilnaerming = f"{float(verdi.evalf(15)):.4g}".replace(".", ",").replace("-", "−")
    return f"omtrent {tilnaerming}"


def _beskriv_mengde(mengde: Sym, variabel: str) -> str:
    """Den første delen av en mengde der betingelsen ikke holder."""
    del_ = mengde.args[0] if isinstance(mengde, sympy.Union) else mengde
    if isinstance(del_, sympy.FiniteSet):
        forste = sorted(del_.args, key=lambda v: float(v.evalf(30)))[0]
        return f"{variabel} = {_vis_tall(forste)}"
    return f"{variabel} mellom {_vis_tall(del_.start)} og {_vis_tall(del_.end)}"


def _er_avgjort(mengde: Sym) -> bool:
    deler = mengde.args if isinstance(mengde, sympy.Union) else (mengde,)
    return all(isinstance(d, sympy.FiniteSet | sympy.Interval) for d in deler)


def _brudd(betingelse: _Betingelse, x: Sym, intervall: Sym) -> Sym | None:
    """Mengden i intervallet der betingelsen ikke holder, eller ``None`` når den holder overalt."""
    g = betingelse.uttrykk
    if x not in g.free_symbols:
        fortegn = regning._fortegn(g)
        holder = {
            "ikke_null": fortegn != 0,
            "ikke_negativ": fortegn >= 0,
            "positiv": fortegn > 0,
        }[betingelse.slag]
        return None if holder else intervall
    relasjon = {
        "ikke_null": sympy.Eq(g, 0),
        "ikke_negativ": g < 0,
        "positiv": g <= 0,
    }[betingelse.slag]
    try:
        mengde = sympy.solveset(relasjon, x, intervall)
    except (Regnefeil, TimeoutError):
        raise
    except Exception:
        # SymPy ga opp på en måte vi ikke kjenner. Det er ikke avgjort.
        raise _ikke_avgjort() from None
    if mengde == sympy.S.EmptySet:
        return None
    if not _er_avgjort(mengde):
        raise _ikke_avgjort()
    return mengde


def _ikke_avgjort() -> Regnefeil:
    return Regnefeil(
        "ikke_tall",
        "Figurmotoren kan ikke avgjøre om funksjonen er definert i hele intervallet. "
        "Skriv den enklere.",
    )


def kontroller_definert(uttrykk: str, variabel: str, fra: Fraction, til: Fraction) -> None:
    """Kaster når funksjonen ikke er definert og reell for alle verdier i ``[fra, til]``.

    - ``IkkeDefinert`` (koden ``ikke_tall``) når det er avgjort at den ikke er
      det, med et eksempel på hvor.
    - ``Regnefeil`` ellers når uttrykket ikke kan leses, har andre navn enn
      ``variabel``, er for stort, eller når det ikke kan avgjøres.

    Navnene sjekkes før noe regnes.
    """
    node = _les_uttrykk(uttrykk)
    if andre := sorted(_navn_i(node) - {variabel}):
        raise Regnefeil("navn", f"«{andre[0]}» er ikke {variabel}. Bare {variabel} kan brukes.")
    with _tidsgrense():
        bygger = _Bygger(variabel)
        bygger.bygg(node)
        intervall = sympy.Interval(
            sympy.Rational(fra.numerator, fra.denominator),
            sympy.Rational(til.numerator, til.denominator),
        )
        for betingelse in bygger.betingelser:
            mengde = _brudd(betingelse, bygger.x, intervall)
            if mengde is not None:
                raise IkkeDefinert(
                    f"Funksjonen er ikke definert for {_beskriv_mengde(mengde, variabel)}, "
                    f"fordi {_GRUNN[betingelse.slag]}."
                )
