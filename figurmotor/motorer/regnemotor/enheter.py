r"""Enhetene: dimensjonen kontrollen gir mot enheten i svaret (protokollen ``Enheter``).

Kortet ``enheter``. Reglene står i ``grensesnitt_v2.py`` («Enheter»). Her står
hvordan de er bygget, og det som er lagt til.

Ordlisten
---------

Ordlisten står i ``enheter.json`` ved siden av denne filen (kort 042), og
leses også av formelleseren (``motorer/regelmotor/formel.py``) og kodeporten
(``harness/src/port2/ordliste.ts``), så den står ett sted. Hver enhet har én
post med dimensjonen, skalaen og alle skrivemåtene (``h``, ``t``, ``time``,
``timer`` og ``timers`` er alle ``h``). Mellomrom i en enhet tas bort før den
slås opp (``km / h`` er ``km/h``). En sammensatt enhet har nøyaktig én ``/``
(eller «per») mellom to enheter fra listen, unntatt ``%``. Alt annet er
ukjent, også ``m2`` og ``fot``. Ukjent gir aldri ``like``.

Dimensjonen til kontrollen
--------------------------

Uttrykket leses av en egen leser her, med syntaksen i ``grensesnitt.py``. Det
regnes ikke, og det går aldri til Python som kode. Hvert ledd har en
dimensjon: eksponentene for grunnenhetene, som brøker.

- Et tall og ``pi`` er uten dimensjon.
- Et navn har dimensjonen til enheten sin i ``enheter``. ``None`` er uten.
- ``*`` og ``/`` legger sammen og trekker fra eksponentene.
- ``+`` og ``-`` krever samme dimensjon på begge sider.
- I en potens må eksponenten være uten dimensjon. Har grunntallet dimensjon,
  må eksponenten være et tall i uttrykket (``2``, ``1/2``, ``-1``), ellers kan
  dimensjonen ikke avgjøres.
- ``sqrt(x)`` halverer eksponentene, ``root(x, n)`` deler dem med tallet
  ``n``, og ``abs(x)`` beholder dem.
- En statistikkfunksjon på et datasett har datasettets enhet, unntatt
  ``antall``, som er uten.

**En likning** (ett ``=``): den ukjente er det ene navnet som ikke står i
``enheter``. Hvert ledd har da en dimensjon på formen ``d + p·X``, der ``X``
er dimensjonen til den ukjente. Der to sider av ``+``, ``-`` eller ``=`` har
ulik ``p``, gir de én likning for ``X``. Alle slike må gi samme ``X``, og det
må finnes minst én. ``X`` er dimensjonen kontrollen gir.

``like`` er ``None`` når en enhet er ukjent, et navn mangler i ``enheter``
(i en likning: mer eller mindre enn ett), ``+`` eller ``-`` møter ulike
dimensjoner, en eksponent har dimensjon, eller dimensjonen i en likning ikke
er bestemt. Er det tvil, er svaret aldri ``True``. Et uttrykk som ikke følger
syntaksen, gir ``Regnefeil`` med koden ``uttrykk``. Det rapporterer kontrollen
``svar``.

Samme enhet
-----------

``samme_enhet`` avgjør om to enheter er den samme enheten skrevet ulikt, for
kontrollesingen og måleapparatet: ``h`` og ``timer``, ``m^2`` og ``m²``. Det er
enheten, ikke dimensjonen, som sammenlignes, så ``h`` og ``min`` er ulike, og
``%`` og ingen enhet er ulike. En enhet og ingen enhet er alltid ulike.
``None`` når en av dem er ukjent og tekstene er ulike. Lik tekst etter at
mellomrom er tatt bort og ``^2``/``^3`` er gjort til ``²``/``³``, er alltid
samme enhet, også når den er ukjent (``°C``).
"""

import json
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from typing import Final

from motorer.regelmotor import tall as talleser
from motorer.regelmotor.formel import (
    Blandet,
    Brok,
    Motsatt,
    Parentes,
    Pi,
    Potens,
    Prosent,
    Regning,
    Rot,
    Tall,
    les_tre,
)
from motorer.regelmotor.grensesnitt import Uleselig
from motorer.regnemotor.grensesnitt import RESERVERTE_NAVN, Regnefeil
from motorer.regnemotor.grensesnitt_v2 import STATISTIKKFUNKSJONER, Enhetsresultat

TABELL: Final = Path(__file__).with_name("enheter.json")

# ---------------------------------------------------------------------------
# Listen


@dataclass(frozen=True)
class _Ordliste:
    grunn: tuple[str, ...]
    #: Hver skrivemåte: enheten den sammenlignes som, og dimensjonen.
    enheter: dict[str, tuple[str, tuple[Fraction, ...]]]
    #: Hver enhet: skalaen i grunnenheten, eller None når den ikke er fast.
    skala: dict[str, Fraction | None]
    #: Enhetene som er et antall av noe (``tellende`` i ordlisten).
    tellende: frozenset[str]


def _les_tabell() -> _Ordliste:
    """Ordlisten i ``enheter.json`` (kort 042): én post per enhet med alle skrivemåtene."""
    rå = json.loads(TABELL.read_text(encoding="utf-8"))
    grunn: tuple[str, ...] = tuple(rå["grunnenheter"])
    enheter: dict[str, tuple[str, tuple[Fraction, ...]]] = {}
    skalaer: dict[str, Fraction | None] = {}
    tellende: set[str] = set()
    for post in rå["enheter"]:
        navn = post["enhet"]
        dimensjon = post["dimensjon"]
        ukjente = set(dimensjon) - set(grunn)
        if ukjente:
            raise ValueError(f"{navn}: ukjent grunnenhet {sorted(ukjente)}")
        if navn in skalaer:
            raise ValueError(f"{navn} står to ganger i ordlisten")
        dim = tuple(Fraction(dimensjon.get(g, 0)) for g in grunn)
        skalaer[navn] = None if post["skala"] is None else Fraction(post["skala"])
        if post.get("tellende", False):
            tellende.add(navn)
        if navn not in post["skrivemaater"]:
            raise ValueError(f"{navn} er ikke en av sine egne skrivemåter")
        for skrivemaate in post["skrivemaater"]:
            if skrivemaate in enheter:
                raise ValueError(f"{skrivemaate} står under to enheter i ordlisten")
            enheter[skrivemaate] = (navn, dim)
    return _Ordliste(grunn, enheter, skalaer, frozenset(tellende))


_ORDLISTE: Final = _les_tabell()
GRUNNENHETER: Final = _ORDLISTE.grunn
_ENHETER: Final = _ORDLISTE.enheter
#: Enhetene som er et antall av noe (kort 042).
TELLENDE: Final = _ORDLISTE.tellende


Dimensjon = tuple[Fraction, ...]
UTEN: Final[Dimensjon] = tuple(Fraction(0) for _ in GRUNNENHETER)


@dataclass(frozen=True)
class Enhet:
    """En kjent enhet: skrivemåten alle skrivemåtene sammenlignes med, og dimensjonen."""

    enhet: str
    dimensjon: Dimensjon


def _uten_mellomrom(enhet: str) -> str:
    """Uten mellomrom, og med «per» som «/»: «kr per time» er «kr/time» (kort 027)."""
    return "".join(re.sub(r"\s+per\s+", "/", enhet.strip()).split())


def les_enhet(enhet: str | None) -> Enhet | None:
    """Enheten fra listen, eller ``None`` når den er ukjent. Ingen enhet er uten dimensjon."""
    if enhet is None:
        return Enhet(enhet="", dimensjon=UTEN)
    tekst = _uten_mellomrom(enhet)
    if tekst.count("/") == 1:
        teller, nevner = (_ENHETER.get(del_) for del_ in tekst.split("/"))
        if teller is None or nevner is None or "%" in (teller[0], nevner[0]):
            return None
        return Enhet(
            enhet=f"{teller[0]}/{nevner[0]}",
            dimensjon=tuple(a - b for a, b in zip(teller[1], nevner[1], strict=True)),
        )
    kjent = _ENHETER.get(tekst)
    return None if kjent is None else Enhet(enhet=kjent[0], dimensjon=kjent[1])


def dimensjon_som_tekst(dimensjon: Dimensjon) -> str:
    """For eksempel ``lengde^2``, ``lengde/tid`` eller ``uten dimensjon``."""

    def ledd(navn: str, eksponent: Fraction) -> str:
        if eksponent == 1:
            return navn
        if eksponent.denominator == 1:
            return f"{navn}^{eksponent}"
        return f"{navn}^({eksponent})"

    over = [ledd(n, e) for n, e in zip(GRUNNENHETER, dimensjon, strict=True) if e > 0]
    under = [ledd(n, -e) for n, e in zip(GRUNNENHETER, dimensjon, strict=True) if e < 0]
    if not over and not under:
        return "uten dimensjon"
    teller = "·".join(over) if over else "1"
    if not under:
        return teller
    nevner = under[0] if len(under) == 1 else f"({'·'.join(under)})"
    return f"{teller}/{nevner}"


def _normalisert(enhet: str) -> str:
    return _uten_mellomrom(enhet).replace("^2", "²").replace("^3", "³")


def samme_enhet(a: str | None, b: str | None) -> bool | None:
    """Om ``a`` og ``b`` er samme enhet skrevet ulikt. ``None`` når det ikke kan avgjøres."""
    if a is None or b is None:
        return a is None and b is None
    if _normalisert(a) == _normalisert(b):
        return True
    ea, eb = les_enhet(a), les_enhet(b)
    if ea is None or eb is None:
        return None
    return ea.enhet == eb.enhet


# ---------------------------------------------------------------------------
# Leseren


class _Ukjent(Exception):
    """Dimensjonen kan ikke avgjøres. Gir ``like=None``, med grunnen når den er kjent (kort 042)."""

    def __init__(self, grunn: str | None = None) -> None:
        super().__init__(grunn)
        self.grunn = grunn


_TOKEN: Final = re.compile(
    r"\s*(?:(?P<tall>\d+(?:\.\d+)?)|(?P<navn>[A-Za-z][A-Za-z0-9_]*)|(?P<tegn>\*\*|[-+*/^(),=]))"
)
_MAKS_TEGN: Final = 300
#: En eksponent over grensen er ``Regnefeil``, som i regnemotoren. Verdien av en potens med
#: tall regnes bare når den er liten nok til ikke å bruke opp minnet. Uten verdi er en
#: eksponent ikke et tall, og dimensjonen av en potens med dimensjon kan ikke avgjøres.
_MAKS_EKSPONENT: Final = 100
_MAKS_BIT: Final = 4096


def _bit(tall: Fraction) -> int:
    return tall.numerator.bit_length() + tall.denominator.bit_length()


def _tokens(uttrykk: str) -> list[str]:
    if len(uttrykk) > _MAKS_TEGN:
        raise Regnefeil("uttrykk", f"Uttrykket er lengre enn {_MAKS_TEGN} tegn.")
    ut: list[str] = []
    pos = 0
    while pos < len(uttrykk):
        if uttrykk[pos:].strip() == "":
            break
        treff = _TOKEN.match(uttrykk, pos)
        if treff is None:
            raise Regnefeil("uttrykk", f"Uttrykket kan ikke leses ved «{uttrykk[pos:].strip()}».")
        ut.append(treff.group(treff.lastgroup or "tegn"))
        pos = treff.end()
    if not ut:
        raise Regnefeil("uttrykk", "Uttrykket er tomt.")
    return ["^" if t == "**" else t for t in ut]


@dataclass(frozen=True)
class _Ledd:
    """Dimensjonen ``d + p·X``, og verdien når leddet bare er tall."""

    d: Dimensjon
    p: Fraction = Fraction(0)
    tall: Fraction | None = None
    #: Enheten leddet er målt i, når det er én størrelse ganget eller delt med tall (kort 036).
    enhet: str | None = None
    #: Hvor mye én av tallverdien er i grunnenheten: ``kort/100`` med kort i cm er 1 (meter).
    skala: Fraction | None = None
    #: Tiltak T10: alle skalaene verdien kan ha, der hvert rene tall som ganges eller deles
    #: med en størrelse leses både som et antall og, når det er et omregningstall, som en
    #: omregning. ``None`` når en enhet ikke har fast skala eller lesingene blir for mange.
    skalaer: frozenset[Fraction] | None = frozenset({Fraction(1)})


class _UlikEnhet(Exception):
    """To størrelser med samme dimensjon og ulik enhet legges sammen uten omregning."""

    def __init__(self, a: str, b: str) -> None:
        super().__init__(f"{a} og {b}")
        self.a = a
        self.b = b


def skala(enhet: str | None) -> Fraction | None:
    """Enheten i grunnenheten (m, s, kg, kr), eller None når den ikke er fast (måned, år, °C)."""
    if enhet is None:
        return None
    if "/" in enhet:
        teller, nevner = enhet.split("/", 1)
        a, b = skala(teller), skala(nevner)
        return None if a is None or b is None else a / b
    lest = les_enhet(enhet)
    return None if lest is None else _ORDLISTE.skala.get(lest.enhet)


_MAKS_SKALAER: Final = 64


def _rot_av(x: Fraction, n: Fraction) -> Fraction | None:
    """``x`` opphøyd i ``n`` når svaret er en eksakt brøk, ellers None."""
    if n.denominator == 1:
        return None if x == 0 and n < 0 else x ** int(n)
    if x <= 0 or n.numerator != 1:
        return None
    k = n.denominator
    t, m = round(x.numerator ** (1 / k)), round(x.denominator ** (1 / k))
    for a in (t - 1, t, t + 1):
        for b in (m - 1, m, m + 1):
            if a > 0 and b > 0 and a**k == x.numerator and b**k == x.denominator:
                return Fraction(a, b)
    return None


def _skalaer_opphoyd(a: frozenset[Fraction] | None, n: Fraction) -> frozenset[Fraction] | None:
    if a is None:
        return None
    ut = {_rot_av(s, n) for s in a}
    return None if None in ut else frozenset(x for x in ut if x is not None)


def _med_skala(a: _Ledd) -> bool:
    """Runde 4 (F3): leddet er en størrelse med en skala fra enhetene, også når dimensjonen er
    kansellert: ``kort/langt`` med cm og m har skalaen 1/100. Et rent tall og en størrelse uten
    enhet har bare skalaen 1."""
    return a.d != UTEN or (a.skalaer is not None and a.skalaer != frozenset({Fraction(1)}))


def _skalaer_ganget(a: _Ledd, b: _Ledd, fortegn: int) -> frozenset[Fraction] | None:
    """Tiltak T10: skalaene til ``a * b`` eller ``a / b``. Et rent tall er et antall, og også
    en omregning når det er et omregningstall (``tid*2*60`` med tid i h gir min). Runde 4 (F3):
    også for et forhold uten dimensjon (``1-kort/langt/100``)."""
    if a.skalaer is None or b.skalaer is None:
        return None
    ut = {sa * sb if fortegn == 1 else sa / sb for sa in a.skalaer for sb in b.skalaer}
    if b.tall not in (None, 0) and b.d == UTEN and b.p == 0 and _med_skala(a):
        assert b.tall is not None
        if b.tall in OMREGNINGSTALL:
            ut |= {sa / b.tall if fortegn == 1 else sa * b.tall for sa in a.skalaer}
    if fortegn == 1 and a.tall not in (None, 0) and a.d == UTEN and a.p == 0 and _med_skala(b):
        assert a.tall is not None
        if a.tall in OMREGNINGSTALL:
            ut |= {sb / a.tall for sb in b.skalaer}
    return None if len(ut) > _MAKS_SKALAER else frozenset(ut)


def _sammen(a: _Ledd, b: _Ledd) -> tuple[str | None, Fraction | None]:
    """Enheten og skalaen til ``a ± b``. ``_UlikEnhet`` når enhetene er ulike og skalaen ikke
    viser en omregning: ``langt + kort`` med m og cm, men ikke ``langt + kort/100``."""
    if a.enhet is None or b.enhet is None or a.d != b.d or a.p != 0 or b.p != 0:
        return None, None
    if a.enhet == b.enhet:
        return a.enhet, a.skala
    if a.skala is not None and a.skala == b.skala:
        return a.enhet, a.skala
    if a.skalaer is not None and b.skalaer is not None:
        # Tiltak T10: med fast skala avgjør skalaene i ``sum`` om omregningen er der.
        return None, None
    raise _UlikEnhet(a.enhet, b.enhet)


def _noytral(a: _Ledd) -> bool:
    """Et tall eller en størrelse uten enhet: endrer ikke enheten den ganges med."""
    return a.enhet is None and a.d == UTEN and a.p == 0


def _ganget(a: _Ledd, b: _Ledd, fortegn: int) -> _Ledd:
    d = tuple(x + fortegn * y for x, y in zip(a.d, b.d, strict=True))
    tall: Fraction | None = None
    if a.tall is not None and b.tall is not None:
        if fortegn == 1:
            tall = a.tall * b.tall
        elif b.tall != 0:
            tall = a.tall / b.tall
    enhet: str | None = None
    skala_: Fraction | None = None
    # Kort 036: en størrelse ganget eller delt med et tall beholder enheten, og skalaen følger
    # tallet: ``kort/100`` er kort i hundredeler av cm, altså meter.
    if a.enhet is not None and _noytral(b):
        enhet = a.enhet
        if a.skala is not None and b.tall not in (None, 0):
            skala_ = a.skala / b.tall if fortegn == 1 else a.skala * b.tall
        elif b.tall is None:
            skala_ = a.skala
    elif fortegn == 1 and b.enhet is not None and _noytral(a):
        enhet = b.enhet
        if b.skala is not None and a.tall not in (None, 0):
            skala_ = b.skala / a.tall
        elif a.tall is None:
            skala_ = b.skala
    return _Ledd(
        d=d,
        p=a.p + fortegn * b.p,
        tall=tall,
        enhet=enhet,
        skala=skala_,
        skalaer=_skalaer_ganget(a, b, fortegn),
    )


def _skalert(a: _Ledd, faktor: Fraction) -> _Ledd:
    return _Ledd(
        d=tuple(x * faktor for x in a.d),
        p=a.p * faktor,
        skalaer=_skalaer_opphoyd(a.skalaer, faktor),
    )


def _antall_perioder(grunntall: _Ledd, eksponent: _Ledd) -> bool:
    """Grunntallet er uten dimensjon og eksponenten er en tid (antallet år, måneder …)."""
    tid = tuple(Fraction(1 if g == "tid" else 0) for g in GRUNNENHETER)
    return (
        grunntall.d == UTEN
        and grunntall.p == 0
        and eksponent.p == 0
        and eksponent.d == tid
        and eksponent.tall is None
    )


def _dim_for_melding(a: _Ledd) -> str:
    """Dimensjonen til et ledd slik meldingen sier den (kort 042)."""
    if a.p != 0:
        return "et uttrykk med den ukjente"
    if a.d == UTEN:
        return "uten enhet (et tall eller en størrelse uten enhet)"
    return dimensjon_som_tekst(a.d)


@dataclass
class _Leser:
    tokens: list[str]
    enheter: Mapping[str, Dimensjon | None]
    ukjent: str | None
    pos: int = 0
    #: Enheten hver størrelse er målt i (``les_enhet``), for skalaen (kort 036).
    kanon: Mapping[str, str | None] = field(default_factory=dict)
    #: Verdiene ``X`` må ha, fra hvert sted der to sider har ulik ``p``.
    krav: list[Dimensjon] = field(default_factory=list)

    def neste(self) -> str | None:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def ta(self, forventet: str) -> None:
        if self.neste() != forventet:
            raise Regnefeil("uttrykk", f"Uttrykket mangler «{forventet}».")
        self.pos += 1

    def samme(self, a: _Ledd, b: _Ledd) -> None:
        """``a`` og ``b`` skal ha samme dimensjon (``+``, ``-``, ``=``)."""
        if a.p == b.p:
            if a.d != b.d:
                raise _Ukjent(f"{dimensjon_som_tekst(a.d)} og {dimensjon_som_tekst(b.d)}")
            return
        self.krav.append(tuple((x - y) / (b.p - a.p) for x, y in zip(a.d, b.d, strict=True)))

    def uten_dimensjon(self, a: _Ledd) -> None:
        """``a`` skal være uten dimensjon (en eksponent)."""
        self.samme(a, _Ledd(d=UTEN))

    # sum := ledd (('+'|'-') ledd)*
    def tekst(self, fra: int, til: int) -> str:
        return "".join(self.tokens[fra:til])

    def sum(self) -> _Ledd:
        start = self.pos
        a = self.produkt()
        while self.neste() in ("+", "-"):
            tegn = self.neste()
            midt = self.pos
            self.pos += 1
            b = self.produkt()
            try:
                self.samme(a, b)
            except _Ukjent:
                # Kort 042: meldingen sier hvilke ledd som har ulik dimensjon.
                raise _Ukjent(
                    f"«{self.tekst(start, midt)}» er {_dim_for_melding(a)}, men "
                    f"«{self.tekst(midt + 1, self.pos)}» er {_dim_for_melding(b)}, og de står "
                    f"på hver sin side av «{tegn}»"
                ) from None
            enhet, skala_ = _sammen(a, b)
            skalaer: frozenset[Fraction] | None = None
            if a.skalaer is not None and b.skalaer is not None and a.p == 0 and b.p == 0:
                skalaer = a.skalaer & b.skalaer
                if not skalaer:
                    # Tiltak T10: ingen lesing gir leddene samme skala (2 m + 30 cm).
                    raise _UlikEnhet(
                        a.enhet or _skalaer_som_enheter(a.skalaer, a.d),
                        b.enhet or _skalaer_som_enheter(b.skalaer, b.d),
                    )
            tall = None
            if a.tall is not None and b.tall is not None:
                tall = a.tall + b.tall if tegn == "+" else a.tall - b.tall
            a = _Ledd(d=a.d, p=a.p, tall=tall, enhet=enhet, skala=skala_, skalaer=skalaer)
        return a

    # produkt := fortegn (('*'|'/') fortegn)*
    def produkt(self) -> _Ledd:
        a = self.fortegn()
        while self.neste() in ("*", "/"):
            tegn = self.neste()
            self.pos += 1
            a = _ganget(a, self.fortegn(), 1 if tegn == "*" else -1)
        return a

    # fortegn := ('+'|'-') fortegn | potens
    def fortegn(self) -> _Ledd:
        if self.neste() in ("+", "-"):
            tegn = self.neste()
            self.pos += 1
            a = self.fortegn()
            tall = None if a.tall is None else (a.tall if tegn == "+" else -a.tall)
            return _Ledd(d=a.d, p=a.p, tall=tall, enhet=a.enhet, skala=a.skala, skalaer=a.skalaer)
        return self.potens()

    # potens := atom ('^' fortegn)?
    def potens(self) -> _Ledd:
        grunntall = self.atom()
        if self.neste() != "^":
            return grunntall
        self.pos += 1
        eksponent = self.fortegn()
        if _antall_perioder(grunntall, eksponent):
            # (1 + rente)^antall_ar: en vekstfaktor opphøyd i antallet år er uten dimensjon
            # (kort 027, f2-05 c).
            return _Ledd(d=UTEN)
        self.uten_dimensjon(eksponent)
        if eksponent.tall is None:
            if grunntall.d != UTEN or grunntall.p != 0:
                raise _Ukjent("et grunntall med enhet har en eksponent som ikke er et tall")
            return _Ledd(d=UTEN)
        if abs(eksponent.tall) > _MAKS_EKSPONENT:
            # Som i regnemotoren (``grensesnitt.py``).
            raise Regnefeil(
                "uttrykk", f"En eksponent kan ikke ha absoluttverdi over {_MAKS_EKSPONENT}."
            )
        ut = _skalert(grunntall, eksponent.tall)
        if eksponent.tall == 1:
            # Tiltak T10: ``langt^1`` er langt, med enheten (`potens-smutthull`).
            return grunntall
        tall = None
        if (
            grunntall.tall is not None
            and eksponent.tall.denominator == 1
            and not (grunntall.tall == 0 and eksponent.tall < 0)
            and _bit(grunntall.tall) * abs(eksponent.tall) <= _MAKS_BIT
        ):
            tall = grunntall.tall ** int(eksponent.tall)
        return _Ledd(d=ut.d, p=ut.p, tall=tall, skalaer=ut.skalaer)

    def atom(self) -> _Ledd:
        token = self.neste()
        if token is None:
            raise Regnefeil("uttrykk", "Uttrykket slutter for tidlig.")
        self.pos += 1
        if token == "(":
            a = self.sum()
            self.ta(")")
            return a
        if token[0].isdigit():
            return _Ledd(d=UTEN, tall=Fraction(token))
        if token[0].isalpha():
            if self.neste() == "(":
                return self.funksjon(token)
            return self.navn(token)
        raise Regnefeil("uttrykk", f"Uttrykket kan ikke leses ved «{token}».")

    def navn(self, navn: str) -> _Ledd:
        if navn == "pi":
            return _Ledd(d=UTEN)
        # I det gamle skjemaet kan en størrelse hete «antall» (rapporten fra kortet statistikk,
        # punkt 6). Uten parentes er et navn i ``enheter`` da en størrelse.
        if navn in RESERVERTE_NAVN or (navn in STATISTIKKFUNKSJONER and navn not in self.enheter):
            raise Regnefeil("uttrykk", f"«{navn}» er en funksjon og skrives med parentes.")
        if navn == self.ukjent:
            return _Ledd(d=UTEN, p=Fraction(1))
        if navn not in self.enheter:
            raise _Ukjent(f"«{navn}» er ikke en størrelse i gitt eller data")
        dimensjon = self.enheter[navn]
        if dimensjon is None:
            raise _Ukjent(f"enheten til «{navn}» er ikke i ordlisten")
        kanon = self.kanon.get(navn)
        if kanon is None:
            # Uten enhet: et tall, skala 1. Med en enhet uten fast skala: ukjent.
            return _Ledd(
                d=dimensjon, skalaer=frozenset({Fraction(1)}) if dimensjon == UTEN else None
            )
        sk = skala(kanon)
        if sk is None and dimensjon == UTEN:
            sk_er: frozenset[Fraction] | None = frozenset({Fraction(1)})
        else:
            sk_er = None if sk is None else frozenset({sk})
        return _Ledd(d=dimensjon, enhet=kanon, skala=sk, skalaer=sk_er)

    def funksjon(self, navn: str) -> _Ledd:
        self.ta("(")
        if navn in STATISTIKKFUNKSJONER:
            datasett = self.neste()
            if datasett is None or not datasett[0].isalpha():
                raise Regnefeil("uttrykk", f"«{navn}» tar navnet på et datasett.")
            self.pos += 1
            self.ta(")")
            ledd = self.navn(datasett)
            if ledd.p != 0:
                raise _Ukjent
            return _Ledd(d=UTEN) if navn == "antall" else ledd
        if navn == "sqrt":
            a = self.sum()
            self.ta(")")
            return _skalert(a, Fraction(1, 2))
        if navn in ("abs", "floor", "ceil"):
            # ADR-118: floor og ceil har enheten til argumentet, som abs.
            a = self.sum()
            self.ta(")")
            tall: Fraction | None = None
            if a.tall is not None:
                tall = (
                    abs(a.tall)
                    if navn == "abs"
                    else Fraction(math.floor(a.tall) if navn == "floor" else math.ceil(a.tall))
                )
            return _Ledd(
                d=a.d,
                p=a.p,
                tall=tall,
                enhet=a.enhet,
                skala=a.skala,
                skalaer=a.skalaer,
            )
        if navn == "root":
            a = self.sum()
            self.ta(",")
            n = self.sum()
            self.ta(")")
            self.uten_dimensjon(n)
            if n.tall is None or n.tall == 0:
                raise _Ukjent
            return _skalert(a, 1 / n.tall)
        raise Regnefeil("uttrykk", f"«{navn}» er ikke en kjent funksjon.")


_NAVN: Final = re.compile(r"(?<![A-Za-z0-9_.])[A-Za-z][A-Za-z0-9_]*")
_FUNKSJONER: Final = (
    frozenset({"sqrt", "root", "abs", "floor", "ceil", "pi"}) | STATISTIKKFUNKSJONER
)


def _dimensjon(kontroll: str, enheter: Mapping[str, str | None]) -> Dimensjon:
    """Dimensjonen kontrollen gir. ``_Ukjent`` når den ikke kan avgjøres."""
    return _dimensjon_og_skalaer(kontroll, enheter)[0]


def _dimensjon_og_skalaer(
    kontroll: str, enheter: Mapping[str, str | None]
) -> tuple[Dimensjon, frozenset[Fraction] | None]:
    """Dimensjonen kontrollen gir, og skalaene (``None`` for en likning eller ukjent skala)."""
    tokens = _tokens(kontroll)
    dimensjoner: dict[str, Dimensjon | None] = {}
    kanon: dict[str, str | None] = {}
    for navn, enhet in enheter.items():
        lest = les_enhet(enhet)
        dimensjoner[navn] = None if lest is None else lest.dimensjon
        kanon[navn] = None if lest is None or enhet is None else lest.enhet
    likning = tokens.count("=")
    if likning > 1:
        raise Regnefeil("uttrykk", "En likning har nøyaktig ett «=».")
    ukjent: str | None = None
    if likning == 1:
        mangler = {n for n in _NAVN.findall(kontroll) if n not in _FUNKSJONER} - set(enheter)
        if len(mangler) != 1:
            raise _Ukjent(
                "likningen har ikke nøyaktig ett navn som ikke står i gitt eller data, den ukjente"
            )
        ukjent = mangler.pop()
    leser = _Leser(tokens=tokens, enheter=dimensjoner, ukjent=ukjent, kanon=kanon)
    venstre = leser.sum()
    if likning == 1:
        leser.ta("=")
        hoyre = leser.sum()
        try:
            leser.samme(venstre, hoyre)
        except _Ukjent:
            raise _Ukjent(
                f"venstre side av likningen er {_dim_for_melding(venstre)}, men høyre side er "
                f"{_dim_for_melding(hoyre)}"
            ) from None
    if leser.neste() is not None:
        raise Regnefeil("uttrykk", f"Uttrykket kan ikke leses ved «{leser.neste()}».")
    if likning == 0:
        return venstre.d, venstre.skalaer if venstre.p == 0 else None
    if not leser.krav or any(k != leser.krav[0] for k in leser.krav):
        raise _Ukjent("dimensjonen til den ukjente kan ikke bestemmes av likningen")
    return leser.krav[0], None


def _skalaer_som_enheter(skalaer: frozenset[Fraction], dimensjon: Dimensjon | None) -> str:
    """Enhetene i ordlisten med dimensjonen og en av skalaene: «m» for 1 og lengde."""
    navn = sorted(
        {
            e
            for e, sk in _ORDLISTE.skala.items()
            if sk in skalaer and dimensjon is not None and _ENHETER[e][1] == dimensjon
        }
    )
    return (
        " eller ".join(navn)
        if navn
        else f"{dimensjon_som_tekst(dimensjon or UTEN)} i en annen enhet"
    )


def enhet(
    kontroll: str, enheter: Mapping[str, str | None], svar_enhet: str | None
) -> Enhetsresultat:
    """Dimensjonen til ``kontroll`` med ``enheter``, mot dimensjonen til ``svar_enhet``."""
    grunn: str | None = None
    kontroll_skalaer: frozenset[Fraction] | None = None
    try:
        kontroll_dimensjon: Dimensjon | None
        kontroll_dimensjon, kontroll_skalaer = _dimensjon_og_skalaer(kontroll, enheter)
    except _Ukjent as ukjent:
        kontroll_dimensjon = None
        grunn = ukjent.grunn
    except _UlikEnhet as ulik:
        # Kort 036: m og cm lagt sammen uten omregning. Dimensjonen stemmer, men tallet ikke.
        svar = les_enhet(svar_enhet)
        return Enhetsresultat(
            like=False,
            kontroll_dimensjon=f"ulike enheter: {ulik.a} og {ulik.b} lagt sammen uten omregning",
            svar_dimensjon=None if svar is None else dimensjon_som_tekst(svar.dimensjon),
        )
    svar = les_enhet(svar_enhet)
    svar_dimensjon = None if svar is None else svar.dimensjon
    like = (
        None
        if kontroll_dimensjon is None or svar_dimensjon is None
        else kontroll_dimensjon == svar_dimensjon
    )
    if svar is None and grunn is None:
        grunn = f"enheten «{svar_enhet}» i svaret er ikke i ordlisten"
    svar_skala = skala(svar.enhet) if svar is not None and svar.enhet else None
    if (
        like is True
        and kontroll_skalaer is not None
        and svar_skala is not None
        and svar_dimensjon != UTEN
        and svar_skala not in kontroll_skalaer
    ):
        # Tiltak T10: dimensjonen stemmer, men ingen lesing av kontrollen gir svarets skala
        # (``langt + kort/100`` gir meter, ikke cm; ``areal`` i cm² er ikke m²).
        gir = _skalaer_som_enheter(kontroll_skalaer, svar_dimensjon)
        return Enhetsresultat(
            like=False,
            kontroll_dimensjon=(
                f"ulik skala: kontrollen gir {gir}"
                f", ikke {svar.enhet if svar is not None else svar_enhet}"
            ),
            svar_dimensjon=None if svar_dimensjon is None else dimensjon_som_tekst(svar_dimensjon),
        )
    return Enhetsresultat(
        like=like,
        kontroll_dimensjon=(
            None if kontroll_dimensjon is None else dimensjon_som_tekst(kontroll_dimensjon)
        ),
        svar_dimensjon=None if svar_dimensjon is None else dimensjon_som_tekst(svar_dimensjon),
        grunn=grunn if like is None else None,
    )


# ---------------------------------------------------------------------------
# Omregning i et steg (kort 042)
#
# Et steg kan bruke en enhet oppgaven ellers ikke bruker (timer når oppgaven har minutter), når
# regnestykket foran viser at enheten og skalaen stemmer. ``omregning`` prøver det: hvert tall
# i regnestykket er enten en av størrelsene (gitt, et tidligere svar eller et tidligere steg) med
# samme verdi, med enheten sin, eller et rent tall. Et rent tall ganget eller delt med en
# størrelse kan være en omregning (``30 : 60`` er 30 min i timer) eller et antall (``0{,}5 : 2``
# er halve tiden). Ledd som legges sammen, har samme dimensjon og samme skala, så ``2 + 30`` med
# 2 m og 30 cm aldri blir et tall i en enhet. Steget stemmer når minst én lesing gir enhetens
# dimensjon og skala. ``30`` kalt timer, når 30 er minutter, stemmer ikke.


@dataclass(frozen=True)
class _Lesing:
    d: Dimensjon
    skala: Fraction
    #: Verdien når lesingen er et rent tall, ellers None.
    tall: Fraction | None = None
    #: Runde 4 (F2): et rent tall der hvert tall i deluttrykket er i ``antall`` (elevteksten,
    #: resultatene og svarene før), så det har et annet opphav enn en omregning: 3 + 7 med «tre
    #: voksne og sju barn». Bare for et rent tall, så mengden av lesinger ikke vokser.
    opphav: bool = False


_MAKS_LESINGER: Final = 256


class _Uavgjort(Exception):
    """Regnestykket kan ikke leses med enheter (en bokstav, en rot …)."""


def _rent(tall: Fraction | None, opphav: bool = False) -> _Lesing:
    return _Lesing(d=UTEN, skala=Fraction(1), tall=tall, opphav=opphav and tall is not None)


def _som_antall(x: _Lesing, antall: frozenset[Fraction] | None) -> bool:
    """Tiltak T10 og runde 4 (F2): et rent tall som også er et antall: verdien er i ``antall``,
    eller hvert tall i deluttrykket er det."""
    return antall is not None and (x.tall in antall or x.opphav)


def _begrens(lesinger: set[_Lesing]) -> set[_Lesing]:
    if len(lesinger) > _MAKS_LESINGER:
        raise _Uavgjort
    return lesinger


def _omregningstall() -> frozenset[Fraction]:
    """Forholdene mellom to enheter med samme dimensjon og fast skala i ordlisten (60, 1000,
    3600, 24, 7 …), og forholdene mellom to slike forhold (3,6 for km/h og m/s)."""
    etter_dim: dict[Dimensjon, set[Fraction]] = {}
    for _, (enhet_, dim) in _ENHETER.items():
        sk = _ORDLISTE.skala.get(enhet_)
        if sk is not None and dim != UTEN:
            etter_dim.setdefault(dim, set()).add(sk)
    forhold = {a / b for skalaer in etter_dim.values() for a in skalaer for b in skalaer}
    forhold |= {a / b for a in forhold for b in forhold}
    return frozenset(forhold - {Fraction(1)})


OMREGNINGSTALL: Final = _omregningstall()


def _ekte_skalaer() -> frozenset[tuple[Dimensjon, Fraction]]:
    """Dimensjonen og skalaen til hver enhet i ordlisten med fast skala, og til hver sammensatt
    enhet med én «/» (km/h, kr/kg)."""
    enkle = {
        (dim, sk)
        for _, (enhet_, dim) in _ENHETER.items()
        if (sk := _ORDLISTE.skala.get(enhet_)) is not None and dim != UTEN
    }
    sammensatte = {
        (tuple(x - y for x, y in zip(da, db, strict=True)), sa / sb)
        for da, sa in enkle
        for db, sb in enkle
        if da != db
    }
    return frozenset(enkle | sammensatte)


_EKTE_SKALAER: Final = _ekte_skalaer()


def _antall_periode(tall: Fraction, omregnet: _Lesing, antall: frozenset[Fraction] | None) -> bool:
    """Runde 3 (E2): med ``antall`` (``skalafeil``) er et periodetall (7, 24 …) en omregning bare
    når omregningen gir skalaen til en enhet som finnes. 2 h · 7 er ikke en enhet (h/7), så 7 er
    et antall: «2 · 7 = 14 h» for 2 timer hver dag i en uke. 3 uker · 7 er døgn, så «3 · 7 = 21
    uker» er fortsatt feil skala, og 2 døgn · 24 er h. 60, 100 og de andre omregningstallene er
    ikke periodetall og er en omregning som før («48/60 = 0,8 min»)."""
    return (
        antall is not None
        and tall in _ANTALL_ALLTID
        and (omregnet.d, omregnet.skala) not in _EKTE_SKALAER
    )


def _gang(
    a: _Lesing, b: _Lesing, fortegn: int, antall: frozenset[Fraction] | None = None
) -> set[_Lesing]:
    d = tuple(x + fortegn * y for x, y in zip(a.d, b.d, strict=True))
    tall = None
    if a.tall is not None and b.tall is not None:
        if fortegn == 1:
            tall = a.tall * b.tall
        elif b.tall != 0:
            tall = a.tall / b.tall
    plain = _Lesing(
        d=d,
        skala=a.skala * b.skala if fortegn == 1 else a.skala / b.skala,
        tall=tall,
        opphav=tall is not None and a.opphav and b.opphav,
    )
    # Runde 2 (eieren): et rent tall ganget eller delt med en størrelse er en omregning når det er
    # et omregningstall (60, 1000, 3,6 …), ellers et antall. Aldri begge: da kunne ``30 : 60 · 60``
    # bruke den ene 60 som omregning og den andre som antall (`min-skalakansellering`).
    if b.tall not in (None, 0) and b.d == UTEN and a.d != UTEN:
        assert b.tall is not None
        if b.tall in OMREGNINGSTALL:
            omregnet = _Lesing(d=d, skala=a.skala / b.tall if fortegn == 1 else a.skala * b.tall)
            if _antall_periode(b.tall, omregnet, antall):
                return {plain}
            # Tiltak T10: med ``antall`` (kjent enhet) er et omregningstall som også står i
            # elevteksten, også et antall.
            return {omregnet, plain} if _som_antall(b, antall) else {omregnet}
        return {plain}
    if fortegn == 1 and a.tall not in (None, 0) and a.d == UTEN and b.d != UTEN:
        assert a.tall is not None
        if a.tall in OMREGNINGSTALL:
            omregnet = _Lesing(d=d, skala=b.skala / a.tall)
            if _antall_periode(a.tall, omregnet, antall):
                return {plain}
            return {omregnet, plain} if _som_antall(a, antall) else {omregnet}
        return {plain}
    return {plain}


def _lesinger(
    tre: object,
    storrelser: Sequence[tuple[Fraction, Enhet, Fraction]],
    antall: frozenset[Fraction] | None = None,
    konflikter: list[Dimensjon] | None = None,
) -> set[_Lesing]:
    def les(t: object) -> set[_Lesing]:
        return _lesinger(t, storrelser, antall, konflikter)

    match tre:
        case Tall(tekst):
            verdi = Fraction(tekst)
            ut = {_rent(verdi, antall is not None and verdi in antall)}
            for v, e, sk in storrelser:
                if v == verdi:
                    ut.add(_Lesing(d=e.dimensjon, skala=sk))
            return ut
        case Pi():
            return {_rent(None)}
        case Blandet():
            return {_rent(None)}
        case Prosent(innhold):
            return {_rent(None) for x in les(innhold) if x.d == UTEN}
        case Parentes(inni) | Motsatt(inni):
            return les(inni)
        case Brok(a, b):
            return _par(les(a), les(b), "/", antall, konflikter)
        case Regning(tegn, a, b):
            return _par(les(a), les(b), tegn, antall, konflikter)
        case Potens(grunntall, Tall(tekst)) if Fraction(tekst).denominator == 1:
            k = int(Fraction(tekst))
            if abs(k) > 3:
                raise _Uavgjort
            return {
                _Lesing(
                    d=tuple(x * k for x in g.d),
                    skala=g.skala**k,
                    tall=None if g.tall is None or (g.tall == 0 and k < 0) else g.tall**k,
                    opphav=g.opphav and not (g.tall == 0 and k < 0),
                )
                for g in les(grunntall)
            }
        case Rot(radikand, None):
            # Runde 2: kvadratroten av et areal er en lengde (`areal-rot-riktig`).
            roter: set[_Lesing] = set()
            for g in les(radikand):
                rot = _kvadratrot(g.skala)
                if rot is None or any(x.denominator != 1 or x % 2 != 0 for x in g.d):
                    continue
                tall = None if g.tall is None else _kvadratrot(g.tall)
                roter.add(
                    _Lesing(
                        d=tuple(x / 2 for x in g.d),
                        skala=rot,
                        tall=tall,
                        opphav=g.opphav and tall is not None,
                    )
                )
            if not roter:
                raise _Uavgjort
            return roter
        case _:
            raise _Uavgjort


def _kvadratrot(x: Fraction) -> Fraction | None:
    """Den eksakte kvadratroten av en brøk, eller None når den ikke er rasjonal."""
    if x < 0:
        return None
    t, n = math.isqrt(x.numerator), math.isqrt(x.denominator)
    return Fraction(t, n) if t * t == x.numerator and n * n == x.denominator else None


def _par(
    venstre: set[_Lesing],
    hoyre: set[_Lesing],
    tegn: str,
    antall: frozenset[Fraction] | None = None,
    konflikter: list[Dimensjon] | None = None,
) -> set[_Lesing]:
    ut: set[_Lesing] = set()
    if tegn in ("+", "-") and konflikter is not None:
        # Runde 4 (F1): begge ledd kan leses med samme dimensjon, men ingen lesing gir dem samme
        # skala (2 · 100 + 30 · 100 med 2 m og 30 cm). Det er vist feil skala, ikke et steg som
        # ikke kan leses. Rene tall er verken bevis eller enighet.
        for dim in ({a.d for a in venstre} & {b.d for b in hoyre}) - {UTEN}:
            v = {a.skala for a in venstre if a.d == dim}
            h = {b.skala for b in hoyre if b.d == dim}
            if not v & h:
                konflikter.append(dim)
    for a in venstre:
        for b in hoyre:
            if tegn in ("+", "-"):
                if a.d == b.d and a.skala == b.skala:
                    tall = None
                    if a.tall is not None and b.tall is not None:
                        tall = a.tall + b.tall if tegn == "+" else a.tall - b.tall
                    ut.add(
                        _Lesing(
                            d=a.d,
                            skala=a.skala,
                            tall=tall,
                            opphav=tall is not None and a.opphav and b.opphav,
                        )
                    )
            else:
                ut |= _gang(a, b, 1 if tegn == "*" else -1, antall)
    return _begrens(ut)


def omregning(formel: str, storrelser: Sequence[tuple[str, str]], enhet: str) -> bool | None:
    """Om et ledd foran det siste i ``formel`` gir ``enhet`` med riktig skala (kort 042).

    ``storrelser`` er verdien (desimaltall med punktum) og enheten til størrelsene tallene kan
    være. ``True`` når minst ett ledd har en lesing med enhetens dimensjon og skala. ``False`` når
    leddene kan leses, men ingen lesing gir enheten. ``None`` når enheten ikke har fast skala,
    formelen ikke kan leses, eller den har bare ett ledd.
    """
    maal = les_enhet(enhet)
    maalskala = skala(enhet)
    if maal is None or maalskala is None or maal.dimensjon == UTEN:
        return None
    kjente: list[tuple[Fraction, Enhet, Fraction]] = []
    for verdi, e in storrelser:
        lest, sk = les_enhet(e), skala(e)
        try:
            v = Fraction(verdi)
        except (ValueError, ZeroDivisionError):
            continue
        if lest is not None and sk is not None and lest.dimensjon != UTEN:
            kjente.append((v, lest, sk))
    try:
        deler, _, _ = les_tre(formel)
    except Uleselig:
        return None
    if len(deler) < 2:
        return None
    lest_noe = False
    for del_ in deler[:-1]:
        try:
            lesinger = _lesinger(del_, kjente)
        except _Uavgjort:
            continue
        lest_noe = True
        if any(x.d == maal.dimensjon and x.skala == maalskala for x in lesinger):
            return True
    return False if lest_noe else None


#: Tiltak T10, foreløpig, tatt av agent: tall som ofte er et antall perioder uten å stå i
#: teksten (dobling, dager i uka, måneder, timer i døgnet, uker og dager i året). De leses også
#: som et antall i ``skalafeil``, så «5 · 7 = 35 kr» for en uke ikke avvises. 60, 100, 1000 og
#: 3600 er ikke med: «48/60 = 0,8 min» skal stoppes.
_ANTALL_ALLTID: Final = frozenset(Fraction(n) for n in (2, 7, 12, 24, 52, 365))


def antall_i_tekst(tekster: Sequence[str]) -> frozenset[Fraction]:
    """Runde 3 (E3): tallene i elevteksten som kan være et antall i ``skalafeil``, lest med
    talleseren (``tall.py``), som tallkontrollen: tallord er med («ti billetter»), artiklene og
    telleren og nevneren i en brøk i teksten er ikke (T12), men brøken selv er (runde 5). Et
    prosenttall p gir også 100, p/100 og 1 ± p/100, og det gjør en brøk med 100 i nevneren
    (hundredeler) også.
    """
    ut: set[Fraction] = set()
    for tekst in tekster:
        if re.search(r"%|prosent", tekst, re.IGNORECASE):
            ut.add(Fraction(100))
        for t in talleser.uten_brokdeler(talleser.les_tall(tekst)):
            if talleser.er_artikkel(t):
                continue
            deler = talleser.tekstbrok(t)
            if deler is not None:
                # Runde 5: brøken er ett tall i teksten (ADR-097), og verdien er et antall:
                # «3/5 av 2500 kr». 3/5 er også forholdet mellom cm/s og m/min.
                ut.add(Fraction(deler[0], deler[1]))
                if deler[1] == 100:
                    ut |= {Fraction(100), Fraction(deler[0])}
                continue
            if t.type == "brok":
                continue
            verdi = Fraction(t.verdi)
            ut.add(verdi)
            if t.prosent:
                p = verdi / 100
                ut |= {Fraction(100), p, 1 + p}
                if p < 1:
                    ut.add(1 - p)
    return frozenset(ut)


def skalafeil(
    formel: str,
    storrelser: Sequence[tuple[str, str]],
    enhet: str,
    antall: Sequence[str] = (),
    tekster: Sequence[str] = (),
) -> bool:
    """Tiltak T10: om et steg med en enhet oppgaven bruker, viser enheten med feil skala.

    ``True`` bare når et ledd foran det siste kan leses med enhetens dimensjon, og ingen
    lesing av noe ledd gir enhetens skala: «48/60 = 0,8 min» når 48 er minutter, «0,5 · 1 =
    0,5 min» når 0,5 er timer. Ellers ``False``: også når regnestykket ikke kan leses, eller
    ingen lesing har dimensjonen (``75 · 0{,}8 = 60`` km, der 0,8 ikke har enhet i teksten).
    Et omregningstall er en omregning, og også et antall når det står i ``antall`` (resultatene
    og svarene før) eller i ``tekster`` (elevteksten, ``antall_i_tekst``). Andre rene tall er et
    antall.
    """
    maal = les_enhet(enhet)
    maalskala = skala(enhet)
    if maal is None or maalskala is None or maal.dimensjon == UTEN:
        return False
    kjente: list[tuple[Fraction, Enhet, Fraction]] = []
    for verdi, e in storrelser:
        lest, sk = les_enhet(e), skala(e)
        try:
            v = Fraction(verdi)
        except (ValueError, ZeroDivisionError):
            continue
        if lest is not None and sk is not None and lest.dimensjon != UTEN:
            kjente.append((v, lest, sk))
    # Perioder er et antall bare når enheten ikke er en tid: «5 · 7 = 35 kr» for en uke, men
    # «3 · 7 = 21» uker for 3 uker er en feil skala (moteksempel).
    tid = GRUNNENHETER.index("tid")
    tall: set[Fraction] = set(_ANTALL_ALLTID) if maal.dimensjon[tid] == 0 else set()
    tall |= antall_i_tekst(tekster)
    for a in antall:
        try:
            tall.add(Fraction(a))
        except (ValueError, ZeroDivisionError):
            continue
    try:
        deler, _, _ = les_tre(formel)
    except Uleselig:
        return False
    if len(deler) < 2:
        return False
    dimensjon_sett = False
    for del_ in deler[:-1]:
        konflikter: list[Dimensjon] = []
        try:
            lesinger = _lesinger(del_, kjente, frozenset(tall), konflikter)
        except _Uavgjort:
            continue
        if konflikter:
            # Runde 4 (F1): to ledd med samme dimensjon og ulik skala lagt sammen.
            dimensjon_sett = True
        for x in lesinger:
            if x.d == maal.dimensjon:
                if x.skala == maalskala:
                    return False
                dimensjon_sett = True
    return dimensjon_sett


# ---------------------------------------------------------------------------
# Tiltak T11: omregningstallene til en levering


def _enhetsmonster() -> re.Pattern[str]:
    alle = sorted(
        (s for s, (e, d) in _ENHETER.items() if d != UTEN and _ORDLISTE.skala.get(e) is not None),
        key=len,
        reverse=True,
    )
    e = "(?:" + "|".join(re.escape(s) for s in alle) + ")"
    return re.compile(rf"(?<![\wæøåÆØÅ])({e})(?:\s*/\s*({e})|\s+per\s+({e}))?(?![\wæøåÆØÅ²³^])")


_ENHET_I_TEKST: Final = _enhetsmonster()


def enheter_i_tekst(tekster: Sequence[str]) -> list[str]:
    """Enhetene med fast skala og dimensjon i tekstene: «cm²», «km/h», «kvadratmeter»."""
    ut: list[str] = []
    for tekst in tekster:
        for m in _ENHET_I_TEKST.finditer(tekst):
            nevner = m.group(2) or m.group(3)
            ut.append(f"{m.group(1)}/{nevner}" if nevner else m.group(1))
    return ut


def omregningstall_mellom(fra: Sequence[str], til: Sequence[str]) -> frozenset[Fraction]:
    """Tiltak T11, runde 3 (E1): forholdene mellom skalaene til en enhet i ``fra`` og en enhet i
    ``til`` med samme dimensjon, begge veier: 10 000 for cm² og m², 3,6 for km/h og m/s.

    Det knytter omregningstallet til enhetene der tallet brukes: enhetene en deloppgave skriver i
    teksten og stegene, mot enhetene oppgaven har brukt til da, eller enhetene kontrollen selv
    regner med. Før gjaldt det
    hele leveringen, så 10 000 fra en omregning i b) ga opphav i en oppgave om kort i a).
    Erstatter ikke ``OMREGNINGSTALL`` i ``grensesnitt.py``. Et forhold mellom to forhold er ikke
    med: 6 er ikke et omregningstall fordi dm/s og m/min finnes.
    """

    def les(enheter: Sequence[str]) -> set[tuple[Dimensjon, Fraction]]:
        ut: set[tuple[Dimensjon, Fraction]] = set()
        for e in enheter:
            lest, sk = les_enhet(e), skala(e)
            if lest is not None and sk is not None and lest.dimensjon != UTEN:
                ut.add((lest.dimensjon, sk))
        return ut

    a, b = les(fra), les(til)
    return frozenset(
        x / y
        for da, sa in a
        for db, sb in b
        if da == db and sa != sb
        for x, y in ((sa, sb), (sb, sa))
    )
