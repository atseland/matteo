"""Regnemotoren: de typede funksjonene rundt SymPy (kort regnemotor-python).

Syntaksen og reglene står i ``grensesnitt.py``. Teksten fra modellen leses
av en egen leser her og blir aldri gitt til SymPy som tekst. Bare tall
(``Rational`` av heltall), ``Symbol`` og SymPys egne funksjoner går inn i
SymPy. Ingen annen kode i repoet kaller SymPy direkte (ADR-055).

Ingen avgjørelse tas med flyttall. Fortegn, likhet, avrunding, sortering og
grenser avgjøres eksakt av ``_fortegn``. Kan den ikke avgjøre, blir det en
feil, aldri et gjett.

Likningene ``los`` løser
------------------------

Den ukjente kan stå i ``+``, ``-``, ``*``, ``/`` og i potenser med en
heltallig eksponent. Under ``sqrt``, ``root`` og ``abs``, eller i en
eksponent som ikke er et helt tall, gir den ``Regnefeil`` med koden
``uttrykk``. Med verdiene satt inn er likningen da ``teller/nevner = 0`` for
to polynomer. Røttene i telleren finnes slik:

- grad 1 og 2 med formel, og ``a*x^n + b`` med en eksakt rot;
- med rasjonale koeffisienter faktoriseres telleren, og hver faktor løses
  som over;
- en faktor av grad 3 eller mer som har reelle røtter, gir ``uttrykk``, og
  det gjør også grad 3 eller mer med irrasjonale koeffisienter.

Hver rot settes inn i likningen slik den ble skrevet. Gir det deling på null
et sted, er den ikke en løsning. Det som returneres, er derfor alle reelle
løsninger, med definisjonsmengden bevart.

Grensene for det som regnes ut
------------------------------

- En eksponent er et tall med absoluttverdi høyst 100 (grensesnittet).
- Ingen brøk i et mellomresultat har teller eller nevner over
  ``GRENSE_BITS`` (omtrent tusen sifre), og ingen likning har grad over 100.
- Høyst ``MAKS_DYBDE`` fortegn, parenteser og potenser inni hverandre.
- Høyst ``TIDSGRENSE_SEKUNDER`` per kall, og aldri lenger enn fristen
  ``sett_frist`` har satt for hele forespørselen. Det første gir
  ``uttrykk``. Det andre gir ``TimeoutError``, for regningen ble ikke
  ferdig. Grensen virker bare i hovedtråden på systemer med ``SIGALRM``.
"""

import functools
import itertools
import re
import signal
import threading
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Final

import sympy
from sympy.core.evalf import PrecisionExhausted
from sympy.polys.polyerrors import NotAlgebraic, PolynomialError

from motorer.regnemotor.grensesnitt import (
    NAVN_MONSTER,
    RESERVERTE_NAVN,
    Kontroll,
    Kontrollresultat,
    Regnefeil,
    Tall,
)

#: Et SymPy-uttrykk. mypy ser ikke inn i SymPy (ADR-055).
Sym = Any

MAKS_TEGN: Final = 300
MAKS_EKSPONENT: Final = 100
GRENSE_BITS: Final = 3400
MAKS_DYBDE: Final = 40
TIDSGRENSE_SEKUNDER: Final = 10.0
#: Gjeldende sifre i ``Tall.desimal``.
SIFRE: Final = 10
#: Hvor mange sifre ``evalf`` kan bruke internt før den gir opp.
MAKS_PRESISJON: Final = 6000

#: ADR-118: floor og ceil gir det nærmeste hele tallet ned og opp («hvor mange hele …»).
_FUNKSJONER: Final = {"sqrt": 1, "abs": 1, "root": 2, "floor": 1, "ceil": 1}

# ---------------------------------------------------------------------------
# Leseren: tekst til et lite syntakstre. Ingenting her kaller SymPy.
# ---------------------------------------------------------------------------

_TOKEN: Final = re.compile(
    r"(?P<tall>[0-9]+(?:\.[0-9]+)?)"
    r"|(?P<navn>[A-Za-z][A-Za-z0-9_]*)"
    r"|(?P<tegn>\*\*|[-+*/^(),=])"
    r"|(?P<blank>[ \t]+)"
)


@dataclass(frozen=True)
class _Symbol:
    slag: str  # "tall", "navn", "tegn" eller "slutt"
    tekst: str


@dataclass(frozen=True)
class _Tall:
    verdi: Fraction


@dataclass(frozen=True)
class _Navn:
    navn: str


@dataclass(frozen=True)
class _Pi:
    pass


@dataclass(frozen=True)
class _Motsatt:
    ledd: "_Node"


@dataclass(frozen=True)
class _Regning:
    tegn: str  # "+", "-", "*" eller "/"
    venstre: "_Node"
    hoyre: "_Node"


@dataclass(frozen=True)
class _Potens:
    grunntall: "_Node"
    eksponent: "_Node"


@dataclass(frozen=True)
class _Funksjon:
    navn: str
    argumenter: tuple["_Node", ...]


_Node = _Tall | _Navn | _Pi | _Motsatt | _Regning | _Potens | _Funksjon


def _feil_uttrykk(melding: str) -> Regnefeil:
    return Regnefeil("uttrykk", melding)


def _vis(tegn: str) -> str:
    return f"«{tegn}»" if tegn.isprintable() else "et usynlig tegn"


def _symboler(tekst: str) -> list[_Symbol]:
    if not tekst.strip():
        raise _feil_uttrykk("Uttrykket er tomt.")
    if len(tekst) > MAKS_TEGN:
        raise _feil_uttrykk(f"Uttrykket er lengre enn {MAKS_TEGN} tegn.")
    symboler: list[_Symbol] = []
    pos = 0
    while pos < len(tekst):
        treff = _TOKEN.match(tekst, pos)
        if treff is None:
            tegn = tekst[pos]
            if tegn == "." and symboler and symboler[-1].slag == "navn":
                raise _feil_uttrykk("Punktum etter et navn er ikke tillatt.")
            if tegn == ".":
                raise _feil_uttrykk("Et desimaltall har sifre både før og etter punktum.")
            if tegn == "_":
                raise _feil_uttrykk("Et navn kan ikke begynne med understrek.")
            raise _feil_uttrykk(f"Tegnet {_vis(tegn)} er ikke tillatt i et uttrykk.")
        slag = treff.lastgroup
        assert slag is not None
        if slag != "blank":
            symboler.append(_Symbol(slag, treff.group()))
        pos = treff.end()
    symboler.append(_Symbol("slutt", ""))
    return symboler


class _Leser:
    """Rekursiv nedstigning. ``^`` binder sterkest og er høyreassosiativ.

    uttrykk  := ledd (("+" | "-") ledd)*
    ledd     := faktor (("*" | "/") faktor)*
    faktor   := ("+" | "-") faktor | potens
    potens   := atom (("^" | "**") faktor)?
    atom     := tall | navn | funksjon "(" argumenter ")" | "(" uttrykk ")"
    """

    def __init__(self, symboler: list[_Symbol]) -> None:
        self._symboler = symboler
        self._pos = 0
        self._dybde = 0

    def _neste(self) -> _Symbol:
        return self._symboler[self._pos]

    def _ta(self) -> _Symbol:
        symbol = self._symboler[self._pos]
        self._pos += 1
        return symbol

    def _er(self, *tegn: str) -> bool:
        neste = self._neste()
        return neste.slag == "tegn" and neste.tekst in tegn

    def les_helt(self) -> _Node:
        node = self._uttrykk()
        neste = self._neste()
        if neste.slag != "slutt":
            raise self._uventet(neste)
        return node

    def les_til_likhetstegn(self) -> _Node:
        node = self._uttrykk()
        neste = self._neste()
        if not self._er("="):
            raise self._uventet(neste)
        self._ta()
        return node

    def _uventet(self, symbol: _Symbol) -> Regnefeil:
        forrige = self._symboler[self._pos - 1] if self._pos > 0 else None
        if symbol.slag == "slutt":
            return _feil_uttrykk("Uttrykket slutter for tidlig.")
        if symbol.tekst == "=":
            return _feil_uttrykk("«=» står på feil sted. Bare en likning har «=», og bare ett.")
        if symbol.tekst == ",":
            if forrige is not None and forrige.slag == "tall":
                return _feil_uttrykk("Bruk punktum i desimaltall, for eksempel 12.5, ikke 12,5.")
            return _feil_uttrykk("Komma brukes bare mellom argumentene i root(x, n).")
        if symbol.tekst == ")":
            return _feil_uttrykk("Parentesene passer ikke sammen.")
        if forrige is not None and (symbol.slag in ("tall", "navn") or symbol.tekst == "("):
            return _feil_uttrykk(
                f"Det mangler et regnetegn foran {_vis(symbol.tekst)}. "
                "Gange skrives med *, for eksempel 2*x."
            )
        return _feil_uttrykk(f"{_vis(symbol.tekst)} står på feil sted.")

    def _uttrykk(self) -> _Node:
        node = self._ledd()
        while self._er("+", "-"):
            tegn = self._ta().tekst
            node = _Regning(tegn, node, self._ledd())
        return node

    def _ledd(self) -> _Node:
        node = self._faktor()
        while self._er("*", "/"):
            tegn = self._ta().tekst
            node = _Regning(tegn, node, self._faktor())
        return node

    def _faktor(self) -> _Node:
        self._dybde += 1
        try:
            if self._dybde > MAKS_DYBDE:
                raise _feil_uttrykk(
                    "Uttrykket har for mange fortegn, parenteser eller potenser inni hverandre."
                )
            if self._er("-"):
                self._ta()
                return _Motsatt(self._faktor())
            if self._er("+"):
                self._ta()
                return self._faktor()
            grunntall = self._atom()
            if self._er("^", "**"):
                self._ta()
                return _Potens(grunntall, self._faktor())
            return grunntall
        finally:
            self._dybde -= 1

    def _atom(self) -> _Node:
        symbol = self._ta()
        if symbol.slag == "tall":
            return _Tall(Fraction(symbol.tekst))
        if symbol.slag == "navn":
            return self._navn(symbol.tekst)
        if symbol.tekst == "(":
            node = self._uttrykk()
            if not self._er(")"):
                raise self._uventet(self._neste())
            self._ta()
            return node
        self._pos -= 1
        raise self._uventet(symbol)

    def _navn(self, navn: str) -> _Node:
        if navn in _FUNKSJONER:
            if not self._er("("):
                raise _feil_uttrykk(f"«{navn}» er en funksjon og skrives {navn}(...).")
            self._ta()
            argumenter = [self._uttrykk()]
            while self._er(","):
                self._ta()
                argumenter.append(self._uttrykk())
            if not self._er(")"):
                raise self._uventet(self._neste())
            self._ta()
            if len(argumenter) != _FUNKSJONER[navn]:
                riktig = "root(x, n)" if navn == "root" else f"{navn}(x)"
                raise _feil_uttrykk(f"«{navn}» skrives {riktig}.")
            return _Funksjon(navn, tuple(argumenter))
        if navn == "pi":
            return _Pi()
        if navn in RESERVERTE_NAVN:
            raise _feil_uttrykk(f"«{navn}» er ikke tillatt i et uttrykk.")
        if "__" in navn:
            raise _feil_uttrykk("Dobbel understrek er ikke tillatt i et navn.")
        if not re.fullmatch(NAVN_MONSTER, navn):
            raise _feil_uttrykk("Et navn har høyst 24 tegn.")
        if self._er("("):
            raise _feil_uttrykk(
                f"«{navn}» er ikke en kjent funksjon. Kjent er sqrt, root, abs, floor og ceil. "
                "Gange skrives med *."
            )
        return _Navn(navn)


def _les_uttrykk(tekst: str) -> _Node:
    symboler = _symboler(tekst)
    if any(s.tekst == "=" for s in symboler if s.slag == "tegn"):
        raise _feil_uttrykk("Uttrykket har «=». Bare en likning har «=».")
    return _Leser(symboler).les_helt()


def _les_likning(tekst: str) -> tuple[_Node, _Node]:
    symboler = _symboler(tekst)
    if sum(1 for s in symboler if s.slag == "tegn" and s.tekst == "=") != 1:
        raise _feil_uttrykk("En likning har nøyaktig ett «=».")
    leser = _Leser(symboler)
    venstre = leser.les_til_likhetstegn()
    return venstre, leser.les_helt()


def _navn_i(node: _Node) -> set[str]:
    match node:
        case _Navn(navn):
            return {navn}
        case _Motsatt(ledd):
            return _navn_i(ledd)
        case _Regning(_, venstre, hoyre):
            return _navn_i(venstre) | _navn_i(hoyre)
        case _Potens(grunntall, eksponent):
            return _navn_i(grunntall) | _navn_i(eksponent)
        case _Funksjon(_, argumenter):
            return set().union(*(_navn_i(a) for a in argumenter))
        case _:
            return set()


# ---------------------------------------------------------------------------
# Byggingen: syntakstreet til SymPy, med kontroll av hvert mellomresultat.
# Alle SymPy-kallene i modulen står herfra og ned.
# ---------------------------------------------------------------------------


def _for_stort() -> Regnefeil:
    return _feil_uttrykk("Tallene blir for store. Regnemotoren regner med høyst tusen sifre.")


class _Udefinert(Regnefeil):
    """``ikke_tall`` der det er avgjort at verdien ikke finnes: deling på null
    eller et tall som ikke er reelt. Bare da kan ``_los`` forkaste en rot.
    Når noe ikke kan avgjøres, er det en vanlig ``Regnefeil``.
    """

    def __init__(self, melding: str) -> None:
        super().__init__("ikke_tall", melding)


def _deling_paa_null() -> Regnefeil:
    return _Udefinert("Deling på null.")


def _ikke_reelt() -> Regnefeil:
    return _Udefinert("Resultatet er ikke et reelt tall.")


def _uavgjort() -> Regnefeil:
    return Regnefeil("ikke_tall", "Regnemotoren kan ikke avgjøre denne verdien sikkert.")


def _reelt(verdi: Sym) -> bool | None:
    """Om tallet er reelt: ``True``, ``False``, eller ``None`` når SymPy ikke vet."""
    svar: bool | None = verdi.is_extended_real
    return svar


def _er_tall(verdi: Sym) -> bool:
    return not verdi.free_symbols


def _bits(verdi: Sym) -> int:
    """Det største antallet bits i en teller eller nevner i ``verdi``."""
    return max(
        (max(int(r.p).bit_length(), int(r.q).bit_length()) for r in verdi.atoms(sympy.Rational)),
        default=0,
    )


_NULLTEST: Final = sympy.Symbol("nulltest")


def _fortegn(verdi: Sym) -> int:
    """Fortegnet til et reelt tall uten ukjente: -1, 0 eller 1, eksakt.

    Først med ``evalf(strict=True)``, som feiler heller enn å gi feil sifre.
    Går presisjonen tom, er tallet null eller svært nær null. Da avgjør det
    minimale polynomet om det er null. Ellers kastes en ``Regnefeil``.
    """
    if verdi.is_Rational:
        return (int(verdi.p) > 0) - (int(verdi.p) < 0)
    try:
        tilnaerming = verdi.evalf(30, strict=True, maxn=MAKS_PRESISJON)
    except PrecisionExhausted:
        tilnaerming = None
    if tilnaerming is not None and tilnaerming.is_Float and tilnaerming.is_zero is False:
        return 1 if tilnaerming.is_positive else -1
    if verdi.has(sympy.pi):
        null = _null_som_funksjon_av_pi(verdi)
    else:
        try:
            null = sympy.minimal_polynomial(verdi, _NULLTEST) == _NULLTEST
        except (NotAlgebraic, NotImplementedError):
            raise _uavgjort() from None
    if null:
        return 0
    raise _uavgjort()


_PI: Final = sympy.Symbol("pi_som_ukjent")


def _null_som_funksjon_av_pi(verdi: Sym) -> bool:
    """Om et tall med pi i seg er null, avgjort eksakt.

    pi er transcendent: den er ikke rot i noe polynom med algebraiske
    koeffisienter. Er tallet en brøk av polynomer i pi, er det derfor null
    bare når telleren er nullpolynomet, det vil si når hver koeffisient er
    null. Koeffisientene er uten pi og avgjøres av ``_fortegn``. Står pi
    et sted der tallet ikke er en slik brøk, for eksempel i sqrt(pi), kan
    det ikke avgjøres.
    """
    teller, _nevner = sympy.fraction(sympy.together(verdi.xreplace({sympy.pi: _PI})))
    try:
        polynom = sympy.Poly(sympy.expand(teller), _PI)
    except PolynomialError:
        raise _uavgjort() from None
    koeffisienter = polynom.all_coeffs()
    if any(k.has(_PI) for k in koeffisienter):
        raise _uavgjort()
    return all(_er_null(k) for k in koeffisienter)


def _er_null(verdi: Sym) -> bool:
    # ADR-112: med bokstaver (parametre i en formel) avgjøres null symbolsk.
    if getattr(verdi, "free_symbols", None):
        return bool(sympy.simplify(sympy.expand(verdi)) == 0)
    return _fortegn(verdi) == 0


def _absoluttverdi(verdi: Sym) -> Sym:
    return -verdi if _fortegn(verdi) < 0 else verdi


def _kontroller_mellomresultat(verdi: Sym) -> None:
    if _bits(verdi) > GRENSE_BITS:
        raise _for_stort()
    if verdi.has(sympy.zoo):
        raise _deling_paa_null()
    if verdi.has(sympy.nan, sympy.oo, -sympy.oo):
        raise _ikke_reelt()
    if not _er_tall(verdi):
        return
    reelt = _reelt(verdi)
    if reelt is False:
        raise _ikke_reelt()
    if reelt is None:
        raise _uavgjort()


def _ukjent_under_funksjon(navn: str) -> Regnefeil:
    return _feil_uttrykk(
        f"I en likning kan den ukjente ikke stå inne i {navn}(...). "
        "Regnemotoren løser likninger med +, -, *, / og potenser med hele tall."
    )


def _potens(grunntall: Sym, eksponent: Sym) -> Sym:
    if not _er_tall(eksponent):
        raise _feil_uttrykk("En eksponent må være et tall, ikke en ukjent.")
    if _fortegn(_absoluttverdi(eksponent) - MAKS_EKSPONENT) > 0:
        raise _feil_uttrykk(f"En eksponent kan ikke være større enn {MAKS_EKSPONENT}.")
    ovre = abs(Fraction(int(eksponent.p), int(eksponent.q))) if eksponent.is_Rational else 100
    if max(_bits(grunntall), 1) * ovre > GRENSE_BITS:
        raise _for_stort()
    if not _er_tall(grunntall):
        if not eksponent.is_Integer:
            raise _feil_uttrykk(
                "I en likning kan den ukjente bare opphøyes i et helt tall. "
                "Regnemotoren løser ikke likninger med brøkeksponent på den ukjente."
            )
        return sympy.Pow(grunntall, eksponent)
    fortegn = _fortegn(grunntall)
    if fortegn == 0:
        if _fortegn(eksponent) < 0:
            raise _deling_paa_null()
        return sympy.Pow(grunntall, eksponent)
    if fortegn > 0 or eksponent.is_Integer:
        return sympy.Pow(grunntall, eksponent)
    # Negativt grunntall og en eksponent som ikke er et helt tall. Med en
    # forkortet brøk p/q der q er odde, finnes ett reelt svar:
    # (-8)^(2/3) = 4 og (-8)^(1/3) = -2. Ellers er det ikke et reelt tall.
    if eksponent.is_Rational and int(eksponent.q) % 2 == 1:
        positiv = sympy.Pow(-grunntall, eksponent)
        return -positiv if int(eksponent.p) % 2 == 1 else positiv
    raise _ikke_reelt()


def _rot(radikand: Sym, indeks: Sym) -> Sym:
    if not (_er_tall(indeks) and indeks.is_Integer and int(indeks) >= 2):
        raise _feil_uttrykk("I root(x, n) er n et helt tall som er minst 2.")
    if int(indeks) > MAKS_EKSPONENT:
        raise _feil_uttrykk(f"I root(x, n) kan n ikke være større enn {MAKS_EKSPONENT}.")
    if not _er_tall(radikand):
        raise _ukjent_under_funksjon("root")
    if int(indeks) % 2 == 1:
        # Oddetallsrota av et negativt tall er negativ, som i skolen.
        return sympy.real_root(radikand, indeks)
    if _fortegn(radikand) < 0:
        raise _ikke_reelt()
    return sympy.root(radikand, indeks)


def _kvadratrot(radikand: Sym) -> Sym:
    if not _er_tall(radikand):
        raise _ukjent_under_funksjon("sqrt")
    if _fortegn(radikand) < 0:
        raise _ikke_reelt()
    return sympy.sqrt(radikand)


def _tallverdi(argument: Sym) -> Sym:
    if not _er_tall(argument):
        raise _ukjent_under_funksjon("abs")
    return sympy.Abs(argument)


def _heltall(navn: str, argument: Sym) -> Sym:
    """``floor`` og ``ceil`` av et tall (ADR-118). Resultatet er et helt tall."""
    if not _er_tall(argument):
        raise _ukjent_under_funksjon(navn)
    resultat = sympy.floor(argument) if navn == "floor" else sympy.ceiling(argument)
    if not resultat.is_Integer:
        raise _feil_uttrykk(f"{navn} av {sympy.sstr(argument)} kan ikke avgjøres eksakt.")
    return resultat


def _del(teller: Sym, nevner: Sym) -> Sym:
    if _er_tall(nevner) and _er_null(nevner):
        raise _deling_paa_null()
    return teller / nevner


def _bygg(node: _Node, miljo: Mapping[str, Sym]) -> Sym:
    resultat: Sym
    match node:
        case _Tall(verdi):
            resultat = sympy.Rational(verdi.numerator, verdi.denominator)
        case _Navn(navn):
            if navn not in miljo:
                raise Regnefeil("navn", f"«{navn}» har ingen verdi.")
            resultat = miljo[navn]
        case _Pi():
            resultat = sympy.pi
        case _Motsatt(ledd):
            resultat = -_bygg(ledd, miljo)
        case _Regning(tegn, venstre, hoyre):
            a = _bygg(venstre, miljo)
            b = _bygg(hoyre, miljo)
            if tegn == "+":
                resultat = a + b
            elif tegn == "-":
                resultat = a - b
            elif tegn == "*":
                resultat = a * b
            else:
                resultat = _del(a, b)
        case _Potens(grunntall, eksponent):
            resultat = _potens(_bygg(grunntall, miljo), _bygg(eksponent, miljo))
        case _Funksjon("sqrt", (argument,)):
            resultat = _kvadratrot(_bygg(argument, miljo))
        case _Funksjon("abs", (argument,)):
            resultat = _tallverdi(_bygg(argument, miljo))
        case _Funksjon(("floor" | "ceil") as navn, (argument,)):
            # Bokstavene i argumentet sjekkes før det forenkles: floor(x - x) har en bokstav
            # (review P2).
            if any(n in miljo and not _er_tall(miljo[n]) for n in _navn_i(argument)):
                raise _ukjent_under_funksjon(navn)
            resultat = _heltall(navn, _bygg(argument, miljo))
        case _Funksjon("root", (radikand, indeks)):
            resultat = _rot(_bygg(radikand, miljo), _bygg(indeks, miljo))
        case _:  # pragma: no cover - leseren lager ikke andre noder
            raise _feil_uttrykk("Uttrykket kan ikke regnes.")
    _kontroller_mellomresultat(resultat)
    return resultat


def _miljo(verdier: Mapping[str, str]) -> dict[str, Sym]:
    miljo: dict[str, Sym] = {}
    for navn, tekst in verdier.items():
        if not re.fullmatch(NAVN_MONSTER, navn) or "__" in navn:
            raise Regnefeil("navn", "Et navn starter med en bokstav og har høyst 24 tegn.")
        if navn in RESERVERTE_NAVN:
            raise Regnefeil("navn", f"«{navn}» er reservert og kan ikke ha en verdi.")
        node = _les_uttrykk(tekst)
        if navn_i_verdi := sorted(_navn_i(node)):
            raise Regnefeil(
                "navn",
                f"Verdien til «{navn}» har navnet «{navn_i_verdi[0]}» i seg. "
                "En verdi er et tall uten navn.",
            )
        miljo[navn] = _bygg(node, {})
    return miljo


def _tall(verdi: Sym) -> Tall:
    if _er_null(verdi):
        return Tall(eksakt="0", desimal="0")
    try:
        desimal = verdi.evalf(SIFRE, strict=True, maxn=MAKS_PRESISJON)
    except PrecisionExhausted:
        raise _uavgjort() from None
    return Tall(eksakt=str(verdi), desimal=str(desimal))


def _regn(uttrykk: str, verdier: Mapping[str, str]) -> Sym:
    # Verdiene leses før uttrykket, så et reservert navn i verdiene gir
    # ``navn`` også når uttrykket er navnet selv (porten regner ``sqrt``
    # med verdien til ``sqrt``).
    miljo = _miljo(verdier)
    return _bygg(_les_uttrykk(uttrykk), miljo)


# ---------------------------------------------------------------------------
# Likningene.
# ---------------------------------------------------------------------------


def _los(likning: str, ukjent: str, verdier: Mapping[str, str]) -> list[Sym]:
    if not re.fullmatch(NAVN_MONSTER, ukjent) or ukjent in RESERVERTE_NAVN:
        raise Regnefeil("navn", "Den ukjente må være et navn som ikke er reservert.")
    if ukjent in verdier:
        raise Regnefeil("navn", f"«{ukjent}» er den ukjente og kan ikke ha en verdi.")
    miljo = _miljo(verdier)
    venstre, hoyre = _les_likning(likning)
    losninger = _los_noder(venstre, hoyre, ukjent, miljo)
    if losninger is None:
        raise _uendelig(ukjent)
    return losninger


def _los_noder(
    venstre: _Node, hoyre: _Node, ukjent: str, miljo: Mapping[str, Sym]
) -> list[Sym] | None:
    """Alle reelle løsninger, sortert, eller ``None`` når likningen gjelder for alle verdier."""
    if ukjent not in _navn_i(venstre) | _navn_i(hoyre):
        # Uten den ukjente er likningen sann for alle verdier eller for ingen.
        if _er_null(_bygg(venstre, miljo) - _bygg(hoyre, miljo)):
            return None
        return []
    x = sympy.Symbol(ukjent)
    differanse = _bygg(venstre, {**miljo, ukjent: x}) - _bygg(hoyre, {**miljo, ukjent: x})
    teller, _nevner = sympy.fraction(sympy.together(differanse))
    try:
        polynom = sympy.Poly(sympy.expand(teller), x)
    except PolynomialError:
        raise _feil_uttrykk("Regnemotoren kan ikke løse denne likningen eksakt.") from None
    if polynom.degree() > MAKS_EKSPONENT:
        raise _feil_uttrykk(f"Regnemotoren løser likninger med grad høyst {MAKS_EKSPONENT}.")
    koeffisienter = [sympy.Integer(0) if _er_null(k) else k for k in polynom.all_coeffs()]
    if _bits(sympy.Tuple(*koeffisienter)) > GRENSE_BITS:
        raise _for_stort()
    while koeffisienter and koeffisienter[0] == 0:
        koeffisienter.pop(0)
    if not koeffisienter:
        return None
    losninger: list[Sym] = []
    for rot in _reelle_rotter(koeffisienter, x, faktorisert=False):
        # Kontrollregning: roten settes inn i likningen slik den ble skrevet.
        # Gir det deling på null et sted, er den ikke en løsning.
        try:
            innsatt_v = _bygg(venstre, {**miljo, ukjent: rot})
            innsatt_h = _bygg(hoyre, {**miljo, ukjent: rot})
        except _Udefinert:
            continue
        if not _er_null(innsatt_v - innsatt_h):
            raise _feil_uttrykk("En løsning regnemotoren fant, stemmer ikke når den settes inn.")
        if not any(_er_null(rot - funnet) for funnet in losninger):
            losninger.append(rot)
    return sorted(losninger, key=functools.cmp_to_key(_sammenlign))


def _uendelig(ukjent: str) -> Regnefeil:
    return _feil_uttrykk(f"Likningen gjelder for uendelig mange verdier av «{ukjent}».")


def _sammenlign(a: Sym, b: Sym) -> int:
    return _fortegn(a - b)


def _reelle_rotter(koeffisienter: list[Sym], x: Sym, *, faktorisert: bool) -> list[Sym]:
    """De reelle røttene til polynomet med disse koeffisientene, høyeste grad først.

    Koeffisientene er eksakt avgjort: en null er ``Integer(0)``, og den første
    er ikke null.
    """
    rotter: list[Sym] = []
    while koeffisienter[-1] == 0:  # x^k er en faktor
        koeffisienter = koeffisienter[:-1]
        if not rotter:
            rotter.append(sympy.Integer(0))
    grad = len(koeffisienter) - 1
    if grad == 0:
        return rotter
    if all(k == 0 for k in koeffisienter[1:-1]):
        return rotter + _binom(koeffisienter[0], koeffisienter[-1], grad)
    if grad == 2:
        return rotter + _andregrad(*koeffisienter)
    if (forskjovet := _forskjovet_binom(koeffisienter, x, grad)) is not None:
        return rotter + forskjovet
    if not faktorisert and all(k.is_Rational for k in koeffisienter):
        _konstant, faktorer = sympy.factor_list(sympy.Poly(koeffisienter, x))
        for faktor, _multiplisitet in faktorer:
            rotter += _reelle_rotter(faktor.all_coeffs(), x, faktorisert=True)
        return rotter
    if faktorisert and _uten_reelle_rotter(koeffisienter, x):
        return rotter
    raise _feil_uttrykk(
        "Regnemotoren kan ikke skrive løsningene av denne likningen eksakt med sqrt og root."
    )


def _forskjovet_binom(koeffisienter: list[Sym], x: Sym, grad: int) -> list[Sym] | None:
    """Røttene når polynomet er a*(x+h)^grad + b, ellers ``None``.

    Det er formen volumoppgaver gir, for eksempel (x+1)^3 = 2. Utvidet ser
    polynomet ut som en vilkårlig kubisk, så h finnes fra de to øverste
    koeffisientene, og polynomet forskyves tilbake med y = x + h. Er alt
    mellom a*y^grad og b da eksakt null, er det et binom i y.
    """
    a = koeffisienter[0]
    h = koeffisienter[1] / (grad * a)
    polynom = sympy.Poly(koeffisienter, x).as_expr()
    forskjovet = sympy.Poly(sympy.expand(polynom.xreplace({x: x - h})), x).all_coeffs()
    if len(forskjovet) != grad + 1:
        return None
    if not all(_er_null(k) for k in forskjovet[1:-1]):
        return None
    b = forskjovet[-1]
    if _er_null(b):
        return [sympy.expand(-h)]
    return [sympy.expand(y - h) for y in _binom(a, b, grad)]


def _uten_reelle_rotter(koeffisienter: list[Sym], x: Sym) -> bool:
    antall: int = sympy.Poly(koeffisienter, x).count_roots()
    return antall == 0


def _binom(a: Sym, b: Sym, grad: int) -> list[Sym]:
    """Røttene til a*x^grad + b, der a og b ikke er null."""
    c = -b / a
    if grad % 2 == 1:
        return [c if grad == 1 else sympy.real_root(c, grad)]
    if _fortegn(c) < 0:
        return []
    positiv = sympy.root(c, grad)
    return [-positiv, positiv]


def _andregrad(a: Sym, b: Sym, c: Sym) -> list[Sym]:
    # Utvidet, så diskriminanten står på enklest mulig form før rota tas.
    # Ellers kan to løsninger som ligger tett, bli et uttrykk evalf ikke klarer.
    diskriminant = sympy.expand(b**2 - 4 * a * c)
    fortegn = _fortegn(diskriminant)
    if fortegn < 0:
        return []
    if fortegn == 0:
        return [-b / (2 * a)]
    rot = sympy.sqrtdenest(sympy.sqrt(diskriminant))
    return [sympy.expand((-b - rot) / (2 * a)), sympy.expand((-b + rot) / (2 * a))]


# ---------------------------------------------------------------------------
# Sammenligning og avrunding.
# ---------------------------------------------------------------------------


def _gulv(verdi: Sym) -> int:
    """Det største heltallet som er mindre enn eller lik ``verdi``, eksakt."""
    if verdi.is_Rational:
        return int(verdi.p) // int(verdi.q)
    for sifre in (30, 300, 3000):
        try:
            kandidat = int(verdi.evalf(sifre, strict=True, maxn=MAKS_PRESISJON))
        except PrecisionExhausted:
            continue
        for heltall in (kandidat - 1, kandidat, kandidat + 1):
            if _fortegn(verdi - heltall) >= 0 and _fortegn(verdi - heltall - 1) < 0:
                return heltall
    raise _uavgjort()


def _avrund(verdi: Sym, desimaler: int) -> Sym:
    """Avrunder til ``desimaler`` desimaler med 0,5 bort fra null, eksakt."""
    fortegn = _fortegn(verdi)
    skala = sympy.Integer(10) ** desimaler
    heltall = _gulv(_absoluttverdi(verdi) * skala + sympy.Rational(1, 2))
    return fortegn * sympy.Integer(heltall) / skala


#: Et avrundet svar: valgfritt fortegn, sifre, og eventuelt punktum og sifre.
RENT_DESIMALTALL: Final = r"[+-]?[0-9]+(?:\.([0-9]+))?"


def _passer(beregnet: Sym, oppgitt: tuple[Sym, int | None], desimaler: int | None) -> bool:
    """Om et oppgitt svar passer til en utregnet verdi.

    Uten ``desimaler`` må svaret være eksakt lik verdien, og det kan være en
    brøk eller et uttrykk. Med ``desimaler`` er et avrundet svar et tall: et
    rent desimaltall (``_regn_oppgitt``) med høyst så mange desimaler, som
    er lik verdien avrundet til det antallet. ``0.2*25``, ``141/100`` og
    ``(0.330)`` passer da ikke, heller ikke ``0.330`` for 1/3 ved to.
    """
    verdi, skrevne_desimaler = oppgitt
    if desimaler is None:
        return _er_null(beregnet - verdi)
    if skrevne_desimaler is None or skrevne_desimaler > desimaler:
        return False
    return _er_null(_avrund(beregnet, desimaler) - verdi)


def _like(
    beregnet: list[Sym], oppgitte: list[tuple[Sym, int | None]], desimaler: int | None
) -> bool:
    if len(beregnet) != len(oppgitte):
        return False
    for (a, _), (b, _) in itertools.combinations(oppgitte, 2):
        if _er_null(a - b):
            return False  # samme løsning to ganger
    return any(
        all(_passer(b, o, desimaler) for b, o in zip(beregnet, rekkefolge, strict=True))
        for rekkefolge in itertools.permutations(oppgitte)
    )


# ---------------------------------------------------------------------------
# Tidsgrensen og fristen.
# ---------------------------------------------------------------------------

#: Når hele forespørselen må være ferdig, målt med ``time.monotonic``.
_frist: float | None = None


def sett_frist(frist: float | None) -> None:
    """Setter fristen for hele forespørselen (``time.monotonic``), eller fjerner den."""
    global _frist
    _frist = frist


class _Tidsavbrudd(BaseException):
    pass


@contextmanager
def _tidsgrense() -> Iterator[None]:
    rest = None if _frist is None else _frist - time.monotonic()
    if rest is not None and rest <= 0:
        raise TimeoutError("Fristen for forespørselen er ute.")
    if not hasattr(signal, "SIGALRM") or threading.current_thread() is not threading.main_thread():
        yield
        return
    fristen_styrer = rest is not None and rest < TIDSGRENSE_SEKUNDER
    grense = rest if rest is not None and fristen_styrer else TIDSGRENSE_SEKUNDER

    def avbryt(_signal: int, _ramme: object) -> None:
        raise _Tidsavbrudd

    forrige = signal.signal(signal.SIGALRM, avbryt)
    signal.setitimer(signal.ITIMER_REAL, grense)
    try:
        yield
    except _Tidsavbrudd:
        if fristen_styrer:
            raise TimeoutError("Fristen for forespørselen er ute.") from None
        raise _feil_uttrykk(
            f"Regningen tok mer enn {TIDSGRENSE_SEKUNDER:g} sekunder og ble stoppet."
        ) from None
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, forrige)


# ---------------------------------------------------------------------------
# Protokollen ``Regnemotor``.
# ---------------------------------------------------------------------------


def regn(uttrykk: str, verdier: Mapping[str, str]) -> Tall:
    """Regner ut uttrykket med verdiene satt inn."""
    with _tidsgrense():
        return _tall(_regn(uttrykk, verdier))


def los(likning: str, ukjent: str, verdier: Mapping[str, str]) -> list[Tall]:
    """Alle reelle løsninger, sortert stigende. Tom liste når det ikke finnes noen.

    Hvilke likninger som kan løses, står øverst i modulen.
    """
    with _tidsgrense():
        return [_tall(losning) for losning in _los(likning, ukjent, verdier)]


def kontroller(
    kontroll: Kontroll,
    oppgitt: Sequence[str],
    desimaler: int | None,
    verdier: Mapping[str, str],
    positiv: bool = False,
) -> Kontrollresultat:
    """Regner ``kontroll`` og sammenligner med ``oppgitt`` som beskrevet i grensesnittet.

    Med ``positiv`` og en likning er bare løsningene større enn null med (kort 042), som i
    ``los`` i ``regning_v2.py``.

    - ``beregnet`` er den utregnede verdien uten avrunding.
    - ``oppgitt`` er tall uten navn: et svar kan ikke skrives med navnene det
      skal kontrolleres mot.
    - Uten ``desimaler`` er et oppgitt svar likt når det er eksakt lik
      verdien, uansett hvordan det er skrevet. Med ``desimaler`` er det likt
      når det er et rent desimaltall med høyst så mange desimaler, lik
      verdien avrundet (``_passer``): ``5`` er likt for 4,96 ved null
      desimaler, men ikke ``0.2*25``, og ``(0.330)`` er ikke likt for 1/3.
    - En tom ``oppgitt`` er likt bare for en likning uten løsning.
    """
    with _tidsgrense():
        return _kontroller(kontroll, oppgitt, desimaler, verdier, positiv)


def _kontroller(
    kontroll: Kontroll,
    oppgitt: Sequence[str],
    desimaler: int | None,
    verdier: Mapping[str, str],
    positiv: bool = False,
) -> Kontrollresultat:
    if desimaler is not None and not 0 <= desimaler <= 6:
        raise _feil_uttrykk("Antall desimaler er fra 0 til 6.")
    if kontroll.type == "uttrykk":
        if kontroll.ukjent is not None:
            raise _feil_uttrykk("Et uttrykk har ingen ukjent. Bruk en likning.")
        beregnet = [_regn(kontroll.uttrykk, verdier)]
    else:
        if kontroll.ukjent is None:
            raise _feil_uttrykk("En likning må ha en ukjent.")
        beregnet = _los(kontroll.uttrykk, kontroll.ukjent, verdier)
        if positiv:
            beregnet = [v for v in beregnet if _fortegn(v) > 0]
    oppgitte = [_regn_oppgitt(tekst) for tekst in oppgitt]
    return Kontrollresultat(
        like=_like(beregnet, oppgitte, desimaler),
        beregnet=[_tall(verdi) for verdi in beregnet],
    )


def _regn_oppgitt(tekst: str) -> tuple[Sym, int | None]:
    """Verdien av et oppgitt svar, og antall desimaler når det er et rent desimaltall.

    Et rent desimaltall er et valgfritt fortegn, sifre, og eventuelt et
    punktum og flere sifre (``RENT_DESIMALTALL``), uten noe annet. Ellers er
    antallet ``None``, for eksempel for ``0.2*25``, ``1/3`` og ``(0.33)``.
    """
    node = _les_uttrykk(tekst)
    if navn := sorted(_navn_i(node)):
        raise Regnefeil("navn", f"Et oppgitt svar er et tall uten navn, men har «{navn[0]}».")
    rent = re.fullmatch(RENT_DESIMALTALL, tekst.strip())
    return _bygg(node, {}), len(rent.group(1) or "") if rent else None


# ---------------------------------------------------------------------------
# Løsningsforslaget (kortet ``losningsforslag``).
#
# Byggesteinene ``losningsforslag.py`` regner stegene med. Verdiene er
# eksakte og ligger i ``Eksakt``, så SymPy ikke kommer ut av modulen. Hver
# funksjon har sin egen tidsgrense, og ingen av dem kaller hverandre.
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Eksakt:
    """En eksakt verdi regnet her. Sammenlignes bare med funksjonene under."""

    verdi: Sym


@dataclass(frozen=True)
class Mengde:
    """Løsningsmengden til en likning.

    ``alle`` er sann når likningen gjelder for alle verdier der begge sider er
    definert. Ellers er ``verdier`` løsningene, stigende og uten gjentakelser.
    """

    alle: bool
    verdier: tuple[Eksakt, ...]


def les_verdier(verdier: Mapping[str, str]) -> dict[str, Eksakt]:
    """Verdiene i ``gitt`` som eksakte tall. Kaster ``Regnefeil`` som ``regn``."""
    with _tidsgrense():
        return {navn: Eksakt(v) for navn, v in _miljo(verdier).items()}


def _miljo_av(verdier: Mapping[str, Eksakt]) -> dict[str, Sym]:
    return {navn: v.verdi for navn, v in verdier.items()}


def eksakt(uttrykk: str, verdier: Mapping[str, Eksakt]) -> Eksakt:
    """Verdien til et uttrykk uten ukjente, med verdiene satt inn."""
    with _tidsgrense():
        return Eksakt(_bygg(_les_uttrykk(uttrykk), _miljo_av(verdier)))


def losningsmengde(
    likning: str, ukjent: str, verdier: Mapping[str, Eksakt], positiv: bool
) -> Mengde:
    """Løsningsmengden for ``ukjent``, som ``los``, med «alle verdier» som eget svar.

    Med ``positiv`` er bare løsningene større enn null med. Kaster
    ``Regnefeil`` når likningen ikke kan løses eksakt.
    """
    if ukjent in verdier:
        raise Regnefeil("navn", f"«{ukjent}» er den ukjente og kan ikke ha en verdi.")
    with _tidsgrense():
        venstre, hoyre = _les_likning(likning)
        losninger = _los_noder(venstre, hoyre, ukjent, _miljo_av(verdier))
        if losninger is None:
            return Mengde(alle=True, verdier=())
        if positiv:
            losninger = [x for x in losninger if _fortegn(x) > 0]
        return Mengde(alle=False, verdier=tuple(Eksakt(x) for x in losninger))


def _inneholder(mengde: Mengde, verdi: Eksakt) -> bool:
    return mengde.alle or any(_er_null(v.verdi - verdi.verdi) for v in mengde.verdier)


def er_endelig_desimaltall(verdi: Eksakt) -> bool:
    """Om verdien er et rasjonalt tall som kan skrives med endelig mange desimaler."""
    v = verdi.verdi
    if not v.is_Rational:
        return False
    nevner = int(v.q)
    for p in (2, 5):
        while nevner % p == 0:
            nevner //= p
    return nevner == 1


def samme_mengde(a: Mengde, b: Mengde) -> bool:
    """Om to løsningsmengder er like, eksakt."""
    with _tidsgrense():
        if a.alle or b.alle:
            return a.alle and b.alle
        return all(_inneholder(b, v) for v in a.verdier) and all(
            _inneholder(a, v) for v in b.verdier
        )


def delmengde(a: Mengde, b: Mengde) -> bool:
    """Om ``a`` er en delmengde av ``b``, eksakt."""
    with _tidsgrense():
        if b.alle:
            return True
        return not a.alle and all(_inneholder(b, v) for v in a.verdier)


def union(mengder: Sequence[Mengde]) -> Mengde:
    """Unionen av løsningsmengdene, stigende."""
    with _tidsgrense():
        if any(m.alle for m in mengder):
            return Mengde(alle=True, verdier=())
        verdier: list[Sym] = []
        for m in mengder:
            for v in m.verdier:
                if not any(_er_null(v.verdi - x) for x in verdier):
                    verdier.append(v.verdi)
        verdier.sort(key=functools.cmp_to_key(_sammenlign))
        return Mengde(alle=False, verdier=tuple(Eksakt(x) for x in verdier))


def like(a: Eksakt, b: Eksakt) -> bool:
    """Om to verdier er eksakt like."""
    with _tidsgrense():
        return _er_null(a.verdi - b.verdi)


def _nevnere(node: _Node, miljo: Mapping[str, Sym]) -> list[Sym]:
    """Nevnerne i uttrykket slik det er skrevet, før noe er forkortet: det som deles på, og
    grunntallet i en potens med negativ eksponent."""
    match node:
        case _Regning(tegn, venstre, hoyre):
            egen = [_bygg(hoyre, miljo)] if tegn == "/" else []
            return egen + _nevnere(venstre, miljo) + _nevnere(hoyre, miljo)
        case _Potens(grunntall, eksponent):
            eksp = _bygg(eksponent, miljo)
            egen = [_bygg(grunntall, miljo)] if _er_tall(eksp) and _fortegn(eksp) < 0 else []
            return egen + _nevnere(grunntall, miljo) + _nevnere(eksponent, miljo)
        case _Motsatt(ledd):
            return _nevnere(ledd, miljo)
        case _Funksjon(_, argumenter):
            return [n for a in argumenter for n in _nevnere(a, miljo)]
        case _:
            return []


def _nullfaktorer(nevnere: Sequence[Sym], symboler: Sequence[Sym]) -> set[Sym]:
    """De irreduksible faktorene i nevnerne som kan bli null for reelle verdier, normert."""
    faktorer: set[Sym] = set()
    for nevner in nevnere:
        if not nevner.free_symbols & set(symboler):
            continue
        _konstant, liste = sympy.factor_list(sympy.expand(nevner), *symboler)
        for faktor, _grad in liste:
            frie = [x for x in symboler if x in faktor.free_symbols]
            if not frie:
                continue
            polynom = sympy.Poly(faktor, *frie)
            if len(frie) == 1 and polynom.count_roots() == 0:
                continue  # x^2 + 1 blir aldri null
            faktorer.add(polynom.monic().as_expr())
    return faktorer


def like_for_alle(
    venstre: str, hoyre: str, bokstaver: Sequence[str], verdier: Mapping[str, Eksakt]
) -> bool:
    """Om to uttrykk er like for alle verdier av ``bokstaver``.

    Forskjellen skrives som én brøk. Uttrykkene er like når telleren er
    nullpolynomet i bokstavene: hver koeffisient er eksakt null. I tillegg er
    de definert for de samme verdiene (kort 027, leveringskontrakten): nevnerne
    slik de er skrevet, har de samme faktorene som kan bli null. Så
    ``(x − 6)/(x − 6) = 1`` er ikke en omforming, for venstre side er ikke
    definert for x = 6. Kaster ``Regnefeil`` når det ikke kan avgjøres.
    """
    with _tidsgrense():
        miljo = {**_miljo_av(verdier), **{b: sympy.Symbol(b) for b in bokstaver}}
        venstre_node, hoyre_node = _les_uttrykk(venstre), _les_uttrykk(hoyre)
        differanse = _bygg(venstre_node, miljo) - _bygg(hoyre_node, miljo)
        teller, _nevner = sympy.fraction(sympy.together(differanse))
        alle = [sympy.Symbol(b) for b in bokstaver]
        symboler = [x for x in alle if x in teller.free_symbols]
        if not symboler:
            like = _er_null(teller)
        else:
            try:
                polynom = sympy.Poly(sympy.expand(teller), *symboler)
            except PolynomialError:
                raise _uavgjort() from None
            like = all(_er_null(k) for k in polynom.coeffs())
        if not like:
            return False
        try:
            return _nullfaktorer(_nevnere(venstre_node, miljo), alle) == _nullfaktorer(
                _nevnere(hoyre_node, miljo), alle
            )
        except PolynomialError:
            raise _uavgjort() from None


def som_brok(verdi: Eksakt) -> Fraction | None:
    """Verdien som brøk når den er rasjonal, ellers ``None``."""
    v = verdi.verdi
    if v.is_Rational:
        return Fraction(int(v.p), int(v.q))
    return None


def som_brok_av_pi(verdi: Eksakt) -> Fraction | None:
    """k når verdien er k · π med k rasjonal (ADR-118), ellers ``None``."""
    # Eksakt forenkling, ikke en numerisk gjetning: 17π + 1/1 000 000 er ikke 17π (review P1).
    k = sympy.simplify(verdi.verdi / sympy.pi) if verdi.verdi.has(sympy.pi) else None
    if k is not None and k.is_Rational:
        return Fraction(int(k.p), int(k.q))
    return None


def avrundet(verdi: Eksakt, desimaler: int) -> Fraction:
    """Verdien avrundet til ``desimaler`` desimaler med 0,5 bort fra null, eksakt."""
    with _tidsgrense():
        rundet = _avrund(verdi.verdi, desimaler)
        return Fraction(int(rundet.p), int(rundet.q))


def passer(verdi: Eksakt, oppgitt: str, desimaler: int | None) -> bool:
    """Om et oppgitt svar passer til verdien, som i ``kontroller`` (``_passer``)."""
    with _tidsgrense():
        return _passer(verdi.verdi, _regn_oppgitt(oppgitt), desimaler)


def like_svar(beregnet: Sequence[Eksakt], oppgitt: Sequence[str], desimaler: int | None) -> bool:
    """Om de oppgitte svarene er de beregnede verdiene, som i ``kontroller`` (``_like``)."""
    with _tidsgrense():
        return _like([b.verdi for b in beregnet], [_regn_oppgitt(o) for o in oppgitt], desimaler)


def vis(verdi: Eksakt) -> str:
    """Verdien slik meldingene viser den, med desimalkomma.

    Et tall med endelig desimalutvikling skrives som desimaltall. Ellers står
    den eksakte verdien med en tilnærming etter.
    """
    v = verdi.verdi
    if v.is_Rational:
        brok = Fraction(int(v.p), int(v.q))
        nevner = brok.denominator
        for faktor in (2, 5):
            while nevner % faktor == 0:
                nevner //= faktor
        if nevner == 1:
            return _desimaltekst(brok)
    with _tidsgrense():
        tall = _tall(v)
    tilnaerming = tall.desimal.rstrip("0").rstrip(".").replace(".", ",")
    return f"{tall.eksakt} (≈ {tilnaerming})"


def _desimaltekst(brok: Fraction) -> str:
    """En brøk med endelig desimalutvikling som desimaltall med komma."""
    fortegn = "-" if brok < 0 else ""
    brok = abs(brok)
    heltall, rest = divmod(brok.numerator, brok.denominator)
    sifre = ""
    while rest:
        rest *= 10
        siffer, rest = divmod(rest, brok.denominator)
        sifre += str(siffer)
    return f"{fortegn}{heltall}" + (f",{sifre}" if sifre else "")
