r"""Formlene i teksten, lest til uttrykksspråket (kortet ``formel-lesing``).

Oppfyller ``Formelmotor`` i ``grensesnitt.py``, der delmengden av LaTeX står
(«Formlene», «Et steg»). Her står bare det grensesnittet ikke sier.

Leseren bygger et tre og skriver uttrykket fra det. Den oversetter ikke tegn
for tegn, for ``\frac{11}{12} : \frac{5}{8}`` ville da blitt
``(11)/(12)/(5)/(8)``, som regnemotoren leser fra venstre. En brøk skrives
``(a)/(b)`` og får en ytre parentes når den står rett etter et deletegn.
Regnemotoren leser uttrykket med vanlige regler (``regning.py``): ``^``
binder sterkest, så gange og deling fra venstre, så pluss og minus fra
venstre, og ``-3^2`` er ``-(3^2)``.

Lesingen er strengere enn tabellen der formelen ellers kan bety noe annet enn
det læreren ser. Da er den ``Uleselig``, med en melding som sier hvordan
formelen kan skrives:

- Et tall rett før en brøk (``2\frac{1}{2}``): blandet tall eller gange.
- Underforstått gange etter et deletegn i samme ledd (``6 : 2(1 + 2)``,
  ``1/2x``): deles det med det ene eller med produktet?
- En potens rett på en brøk eller en rot (``\frac{3}{2}^2``).
- Et tall rett etter noe annet enn et regnetegn (``x2``, ``(x + 1)2``,
  ``x^23``, ``2 3``).
- To bokstaver rett etter hverandre (``ab``, ``cm``, ``kr``): et ord, en
  enhet eller en funksjon.
- En bokstav rett før en parentes (``f(x)``, men også ``x(x − 4)``):
  funksjonsnavn eller gange. ``x \cdot (x − 4)`` og ``(x − 4)x`` kan leses.
- Fortegn rett etter et regnetegn (``3 \cdot −2``). ``3 \cdot (−2)`` kan
  leses.

Vanlig mellomrom kan stå hvor som helst, som i LaTeX. Hardt mellomrom,
``\,``, ``\ `` og ``~`` står bare som tusenskille mellom grupper på tre
sifre. ``\text{}`` og ``\mathrm{}`` kan ikke ha sifre eller regnetegn, så et
tall eller en regning ikke forsvinner i det som ikke leses.

En formel har høyst ``MAKS_SYMBOLER`` symboler (tall, bokstaver, tegn), så
lesingen ikke går for dypt i et langt ledd. Det er langt over det et
regnestykke på en prøve har, og regnemotoren tar uansett høyst 300 tegn.

``Formeltreff.start`` og ``slutt`` er posisjonene til ``\(`` og rett etter
``\)`` i stegteksten. En ``\(`` uten ``\)`` er en uleselig formel som går ut
teksten. En ``\)`` uten ``\(`` foran er en uleselig formel med bare den.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Literal

from motorer.regelmotor.grensesnitt import Formel, Formeltreff, Steglesing, Uleselig

#: Høyst så mange parenteser, brøker, røtter og potenser inni hverandre.
MAKS_DYBDE: Final = 40
#: Høyst så mange symboler i én formel.
MAKS_SYMBOLER: Final = 300

#: Mellomrom som kan stå hvor som helst.
_VANLIG_MELLOMROM: Final = frozenset(" \t\n\r")
#: Tusenskille med ett tegn. ``\,`` og ``\ `` kommer i tillegg.
_TUSENSKILLE: Final = frozenset(" \u00a0\u202f~")
#: Kan ikke stå i ``\text{}`` og ``\mathrm{}``.
_IKKE_I_TEKST: Final = frozenset("0123456789+-\u2212=\u2248\u2260\u00b7\u00d7:/^*")
_ENKLE_TEGN: Final[dict[str, tuple["Slag", str]]] = {
    "+": ("op", "+"),
    "-": ("op", "-"),
    "−": ("op", "-"),
    "·": ("op", "*"),
    "×": ("op", "*"),
    "/": ("op", "/"),
    ":": ("op", "/"),
    "=": ("rel", "="),
    "≈": ("rel", "≈"),
    "≠": ("rel", "≠"),
    "(": ("(", "("),
    ")": (")", ")"),
    "{": ("{", "{"),
    "}": ("}", "}"),
    "[": ("[", "["),
    "]": ("]", "]"),
    "^": ("^", "^"),
    "%": ("%", "%"),
}
_KOMMANDOER: Final[dict[str, tuple["Slag", str]]] = {
    "cdot": ("op", "*"),
    "times": ("op", "*"),
    "div": ("op", "/"),
    "approx": ("rel", "≈"),
    "ne": ("rel", "≠"),
    "frac": ("frac", "frac"),
    "dfrac": ("frac", "frac"),
    "tfrac": ("frac", "frac"),
    "sqrt": ("sqrt", "sqrt"),
    "pi": ("pi", "pi"),
}
#: Enhetene som kan stå i ``\text{}`` og ``\mathrm{}`` sist i et ledd: skrivemåtene i ordlisten
#: (``motorer/regnemotor/enheter.json``, kort 042). Lukket liste (kort 027): en tekst som ikke er
#: her, er uleselig, så et ord ikke kan skjule et tall eller en bokstav.
_ENHETER: Final = frozenset(
    skrivemaate
    for post in json.loads(
        (Path(__file__).parents[1] / "regnemotor" / "enheter.json").read_text(encoding="utf-8")
    )["enheter"]
    for skrivemaate in post["skrivemaater"]
)
#: Enheter med én bokstav. En annen bokstav i ``\mathrm{}`` er en bokstav i formelen.
_ENHETSBOKSTAVER: Final = frozenset(e for e in _ENHETER if len(e) == 1)


def er_enhet(tekst: str) -> bool:
    """En enhet i den lukkede listen, eller to med ``/`` eller «per» mellom, som ``km/h``,
    ``kr/kg`` og ``km per time`` (kort 042, runde 2)."""
    deler = re.sub(r"\s+per\s+", "/", tekst.replace("\\,", " ").strip()).replace(" ", "").split("/")
    return 1 <= len(deler) <= 2 and all(d in _ENHETER for d in deler)


#: Det som er utenfor delmengden, med det skriveren kan gjøre i stedet.
_HINT: Final = {
    "\\pm": "Skriv de to formlene hver for seg.",
    "±": "Skriv de to formlene hver for seg.",
    "<": "Ulikheter er ikke med.",
    ">": "Ulikheter er ikke med.",
    "≤": "Ulikheter er ikke med.",
    "≥": "Ulikheter er ikke med.",
    "\\le": "Ulikheter er ikke med.",
    "\\ge": "Ulikheter er ikke med.",
    "\\leq": "Ulikheter er ikke med.",
    "\\geq": "Ulikheter er ikke med.",
    "\\lt": "Ulikheter er ikke med.",
    "\\gt": "Ulikheter er ikke med.",
    "\\neq": "Skriv \\ne, og bare i en betingelse som \\(x \\ne 0\\).",
    "|": "Absoluttverdi er ikke med.",
    "_": "Indekser er ikke med.",
    ".": "Desimaltall skrives med komma: 3{,}5.",
    "*": "Gange skrives \\cdot.",
    "[": "Hakeparenteser er ikke med. Bruk ( og ).",
    "]": "Hakeparenteser er ikke med. Bruk ( og ).",
}


def _feil(latex: str, start: int, slutt: int, hva: str) -> Uleselig:
    bit = latex[start:slutt] if slutt > start else latex[start : start + 1]
    hint = _HINT.get(bit)
    melding = f"Formelen «{latex.strip()}» kan ikke leses: «{bit}» {hva}"
    return Uleselig(f"{melding} {hint}" if hint else melding)


# ---------------------------------------------------------------------------
# Symbolene
# ---------------------------------------------------------------------------

Slag = Literal[
    "tall", "bokstav", "op", "rel", "(", ")", "{", "}", "[", "]", "^", "frac", "sqrt", "pi",
    "tekst", "slutt", "%",
]  # fmt: skip


@dataclass(frozen=True)
class _Symbol:
    slag: Slag
    verdi: str
    start: int
    slutt: int
    #: ``\left(`` og ``\right)``, som må høre sammen.
    venstre_hoyre: bool = False


def _er_siffer(tegn: str) -> bool:
    return "0" <= tegn <= "9"


def _er_bokstav(tegn: str) -> bool:
    return "a" <= tegn <= "z" or "A" <= tegn <= "Z"


class _Symbolleser:
    def __init__(self, latex: str) -> None:
        self.latex = latex
        self.pos = 0

    def _mellomrom_her(self, pos: int) -> int:
        """Lengden på ett tusenskille ved ``pos``, eller 0."""
        tekst = self.latex
        if pos < len(tekst) and tekst[pos] in _TUSENSKILLE:
            return 1
        if tekst.startswith("\\,", pos) or tekst.startswith("\\ ", pos):
            return 2
        return 0

    def _desimalkomma_her(self, pos: int) -> int:
        """Lengden på et desimalkomma med et siffer etter, eller 0."""
        tekst = self.latex
        for komma in (",", "{,}"):
            slutt = pos + len(komma)
            if tekst.startswith(komma, pos) and slutt < len(tekst) and _er_siffer(tekst[slutt]):
                return len(komma)
        return 0

    def _sifre(self, pos: int) -> int:
        slutt = pos
        while slutt < len(self.latex) and _er_siffer(self.latex[slutt]):
            slutt += 1
        return slutt

    def _tall(self) -> _Symbol:
        start = self.pos
        slutt = self._sifre(start)
        heltall = self.latex[start:slutt]
        grupper = len(heltall) <= 3
        while grupper:
            mellomrom = self._mellomrom_her(slutt)
            if not mellomrom:
                break
            gruppe_slutt = self._sifre(slutt + mellomrom)
            if gruppe_slutt - (slutt + mellomrom) != 3:
                break
            heltall += self.latex[slutt + mellomrom : gruppe_slutt]
            slutt = gruppe_slutt
        verdi = heltall
        if komma := self._desimalkomma_her(slutt):
            desimaler_slutt = self._sifre(slutt + komma)
            verdi += "." + self.latex[slutt + komma : desimaler_slutt]
            slutt = desimaler_slutt
        self.pos = slutt
        return _Symbol("tall", verdi, start, slutt)

    def _kommando(self) -> _Symbol:
        tekst = self.latex
        start = self.pos
        slutt = start + 1
        while slutt < len(tekst) and _er_bokstav(tekst[slutt]):
            slutt += 1
        if slutt == start + 1:  # \ og ett tegn som ikke er bokstav
            if tekst.startswith("\\%", start):
                self.pos = start + 2
                return _Symbol("%", "%", start, start + 2)
            raise _feil(tekst, start, min(start + 2, len(tekst)), "er ikke med.")
        navn = tekst[start + 1 : slutt]
        self.pos = slutt
        if navn in _KOMMANDOER:
            slag, verdi = _KOMMANDOER[navn]
            return _Symbol(slag, verdi, start, slutt)
        if navn in ("left", "right"):
            self.pos = slutt + 1
            if navn == "left" and tekst.startswith("(", slutt):
                return _Symbol("(", "(", start, slutt + 1, venstre_hoyre=True)
            if navn == "right" and tekst.startswith(")", slutt):
                return _Symbol(")", ")", start, slutt + 1, venstre_hoyre=True)
            raise _feil(tekst, start, slutt + 1, "er ikke med. Bare \\left( og \\right).")
        if navn in ("text", "mathrm"):
            return self._tekst(start)
        raise _feil(tekst, start, slutt, "er ikke med.")

    def _tekst(self, start: int) -> _Symbol:
        tekst = self.latex
        pos = self.pos
        while pos < len(tekst) and tekst[pos] in " \t":
            pos += 1
        if not tekst.startswith("{", pos):
            raise _feil(tekst, start, self.pos, "må ha teksten i { }.")
        dybde = 0
        for slutt in range(pos, len(tekst)):
            if tekst[slutt] == "{":
                dybde += 1
            elif tekst[slutt] == "}":
                dybde -= 1
                if dybde == 0:
                    innhold = tekst[pos + 1 : slutt]
                    self.pos = slutt + 1
                    return self._tekstinnhold(innhold, start, slutt + 1)
        raise _feil(tekst, start, len(tekst), "har ingen } som lukker teksten.")

    def _tekstinnhold(self, innhold: str, start: int, slutt: int) -> _Symbol:
        """Hva ``\\text{…}`` og ``\\mathrm{…}`` er: prosent, en bokstav eller en kjent enhet.

        Alt annet er uleselig, så ingenting i formelen står ukontrollert (kort 027).
        """
        rent = innhold.strip()
        if rent in ("%", "\\%", "prosent"):
            return _Symbol("%", "%", start, slutt)
        if len(rent) == 1 and _er_bokstav(rent) and rent not in _ENHETSBOKSTAVER:
            return _Symbol("bokstav", rent, start, slutt)
        if er_enhet(rent):
            return _Symbol("tekst", rent, start, slutt)
        if any(tegn in _IKKE_I_TEKST for tegn in innhold):
            raise _feil(
                self.latex,
                start,
                slutt,
                "har sifre eller regnetegn i teksten, som ikke leses. "
                "Tall og regning står utenfor \\text{}.",
            )
        raise _feil(
            self.latex,
            start,
            slutt,
            "er ikke en enhet regnemotoren kjenner. I en formel står bare enheter, prosent og "
            "bokstaver i \\text{}. Ord står utenfor formelen.",
        )

    def symboler(self) -> list[_Symbol]:
        tekst = self.latex
        ut: list[_Symbol] = []
        while self.pos < len(tekst):
            tegn = tekst[self.pos]
            if tegn in _VANLIG_MELLOMROM:
                self.pos += 1
                continue
            # Smalt mellomrom utenfor et tall er luft, som i ``13\,\text{cm}`` (kort 027). To
            # tall med bare luft mellom gir fortsatt «tall rett etter» i leseren.
            if mellomrom := self._mellomrom_her(self.pos):
                self.pos += mellomrom
                continue
            if tekst.startswith(("\\;", "\\:", "\\!"), self.pos):
                self.pos += 2
                continue
            if luft := re.match(r"\\q?quad(?![A-Za-z])", tekst[self.pos :]):
                self.pos += luft.end()
                continue
            if _er_siffer(tegn):
                ut.append(self._tall())
            elif _er_bokstav(tegn):
                ut.append(_Symbol("bokstav", tegn, self.pos, self.pos + 1))
                self.pos += 1
            elif tegn == "\\":
                ut.append(self._kommando())
            elif tekst.startswith("{,}", self.pos):
                raise _feil(tekst, self.pos, self.pos + 3, "er desimalkomma bare mellom sifre.")
            elif tegn in _ENKLE_TEGN:
                slag, verdi = _ENKLE_TEGN[tegn]
                ut.append(_Symbol(slag, verdi, self.pos, self.pos + 1))
                self.pos += 1
            elif tegn == ",":
                raise _feil(tekst, self.pos, self.pos + 1, "er desimalkomma bare mellom sifre.")
            else:
                raise _feil(tekst, self.pos, self.pos + 1, "er ikke med.")
        ut.append(_Symbol("slutt", "", len(tekst), len(tekst)))
        return ut


# ---------------------------------------------------------------------------
# Treet
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Tall:
    tekst: str


#: Bokstaver som står for en funksjon i skolen: \(f(x)\), \(g(2)\). En annen bokstav rett før
#: en parentes er gange (ADR-112).
FUNKSJONSNAVN: Final = frozenset({"f", "g", "h"})


@dataclass(frozen=True)
class Bokstav:
    navn: str


@dataclass(frozen=True)
class Pi:
    pass


@dataclass(frozen=True)
class Parentes:
    innhold: "Node"


@dataclass(frozen=True)
class Brok:
    teller: "Node"
    nevner: "Node"


@dataclass(frozen=True)
class Rot:
    radikand: "Node"
    indeks: "Node | None"


@dataclass(frozen=True)
class Potens:
    grunntall: "Node"
    eksponent: "Node"


@dataclass(frozen=True)
class Motsatt:
    ledd: "Node"


@dataclass(frozen=True)
class Regning:
    tegn: Literal["+", "-", "*", "/"]
    venstre: "Node"
    hoyre: "Node"


@dataclass(frozen=True)
class Prosent:
    """``20\\%``: tallet delt på 100 (kort 027)."""

    innhold: "Node"


@dataclass(frozen=True)
class Blandet:
    """``2\\frac{1}{3}`` i en oppgave om blandede tall: heltallet pluss brøken (kort 027)."""

    heltall: "Tall"
    brok: "Brok"


Node = Tall | Bokstav | Pi | Parentes | Brok | Rot | Potens | Motsatt | Regning | Prosent | Blandet

_FAKTORSTART: Final = frozenset({"tall", "bokstav", "(", "frac", "sqrt", "pi"})


class _Leser:
    """Rekursiv nedstigning over symbolene.

    formel   := [rel] ledd (rel ledd)*
    ledd     := uttrykk [tekst]
    uttrykk  := ["-"] produkt (("+" | "-") produkt)*
    produkt  := potens (("*" | "/") potens | potens)*   (det siste er underforstått gange)
    potens   := atom ["^" eksponent]
    atom     := tall | bokstav | pi | "(" uttrykk ")" | frac {uttrykk}{uttrykk}
              | sqrt ["[" uttrykk "]"] {uttrykk}
    """

    def __init__(self, latex: str, blandet: bool = False) -> None:
        self.latex = latex
        self.blandet = blandet
        self.symboler = _Symbolleser(latex).symboler()
        if len(self.symboler) > MAKS_SYMBOLER:
            raise Uleselig(
                f"Formelen «{latex.strip()[:60]} …» har mer enn {MAKS_SYMBOLER} tall, "
                "bokstaver og tegn. Del den opp."
            )
        self.pos = 0
        self.dybde = 0
        #: Enheten i ``\\text{}`` sist i hvert ledd, eller None (kort 036).
        self.enheter: list[str | None] = []

    def _neste(self) -> _Symbol:
        return self.symboler[self.pos]

    def _ta(self) -> _Symbol:
        symbol = self.symboler[self.pos]
        self.pos += 1
        return symbol

    def _feil(self, symbol: _Symbol, hva: str) -> Uleselig:
        if symbol.slag == "slutt":
            return Uleselig(
                f"Formelen «{self.latex.strip()}» kan ikke leses: den slutter før den er ferdig."
            )
        return _feil(self.latex, symbol.start, symbol.slutt, hva)

    def _mellom(self, fra: _Symbol, til: _Symbol, hva: str) -> Uleselig:
        return _feil(self.latex, fra.start, til.slutt, hva)

    def _forvent(self, slag: Slag, hva: str) -> _Symbol:
        symbol = self._neste()
        if symbol.slag != slag:
            raise self._feil(symbol, hva)
        return self._ta()

    def _dypere(self, symbol: _Symbol) -> None:
        self.dybde += 1
        if self.dybde > MAKS_DYBDE:
            raise self._feil(
                symbol, "har for mange parenteser, brøker eller potenser inni hverandre."
            )

    # formel og ledd

    def formel(self) -> tuple[list[Node], list[str], str | None]:
        if self._neste().slag == "slutt":
            raise Uleselig("Formelen er tom.")
        relasjoner: list[str] = []
        starter_med: str | None = None
        if self._neste().slag == "rel":
            starter_med = self._ta().verdi
            relasjoner.append(starter_med)
        deler = [self._ledd()]
        while self._neste().slag == "rel":
            relasjoner.append(self._ta().verdi)
            deler.append(self._ledd())
        slutt = self._neste()
        if slutt.slag != "slutt":
            raise self._feil(slutt, "står på feil sted.")
        return deler, relasjoner, starter_med

    def _ledd(self) -> Node:
        if self._neste().slag in ("rel", "slutt"):
            raise self._feil(self._neste(), "kommer der det skulle stått et ledd.")
        node = self._uttrykk()
        enhet: str | None = None
        if self._neste().slag == "tekst":
            tekst = self._ta()
            enhet = tekst.verdi or None
            start = self.pos
            self._enhetseksponent()
            if enhet is not None and self.pos > start:
                eksponent = "".join(x.verdi for x in self.symboler[start + 1 : self.pos])
                enhet += "^" + eksponent.strip("{}")
        self.enheter.append(enhet)
        if enhet is not None and self._neste().slag not in ("rel", "slutt"):
            raise self._mellom(
                tekst,
                self._neste(),
                "har noe etter teksten. \\text{} står bare sist i et ledd.",
            )
        return node

    def _enhetseksponent(self) -> None:
        """``\\text{m}^2`` og ``\\text{m}^{3}``: eksponenten hører til enheten."""
        if self._neste().slag != "^":
            return
        start = self.pos
        self._ta()
        if self._neste().slag == "{":
            self._ta()
            tall = self._neste()
            self._ta()
            lukk = self._neste()
            self._ta()
            if tall.slag == "tall" and tall.verdi in ("2", "3") and lukk.slag == "}":
                return
        else:
            tall = self._ta()
            if tall.slag == "tall" and tall.verdi in ("2", "3"):
                return
        raise self._feil(self.symboler[start], "står etter en enhet. Bare m^2 og m^3 kan leses.")

    # uttrykk

    def _uttrykk(self) -> Node:
        forste = self._neste()
        if forste.slag == "op" and forste.verdi == "+":
            raise self._feil(forste, "kan ikke stå først. Skriv tallet uten +.")
        negativ = forste.slag == "op" and forste.verdi == "-"
        if negativ:
            self._ta()
        node: Node = self._produkt()
        if negativ:
            node = Motsatt(node)
        while (symbol := self._neste()).slag == "op" and symbol.verdi in ("+", "-"):
            self._ta()
            tegn: Literal["+", "-"] = "+" if symbol.verdi == "+" else "-"
            node = Regning(tegn, node, self._produkt())
        return node

    def _faktor_etter_tegn(self, tegn: _Symbol) -> None:
        neste = self._neste()
        if neste.slag == "op":
            raise self._mellom(
                tegn, neste, "er to regnetegn etter hverandre. Sett fortegnet i en parentes."
            )
        if neste.slag not in _FAKTORSTART:
            raise self._feil(
                neste, "kommer der det skulle stått et tall, en bokstav eller en parentes."
            )

    def _produkt(self) -> Node:
        self._faktor_etter_tegn(self.symboler[self.pos - 1] if self.pos else self._neste())
        node = self._potens()
        venstre = node
        har_deling = False
        while True:
            symbol = self._neste()
            if symbol.slag == "op" and symbol.verdi in ("*", "/"):
                self._ta()
                self._faktor_etter_tegn(symbol)
                hoyre = self._potens()
                tegn: Literal["*", "/"] = "*" if symbol.verdi == "*" else "/"
                har_deling = har_deling or tegn == "/"
                node = Regning(tegn, node, hoyre)
                venstre = hoyre
            elif (
                self.blandet
                and symbol.slag == "frac"
                and isinstance(venstre, Tall)
                and self.symboler[self.pos - 1].slag == "tall"
            ):
                node = self._blandet(node, venstre, symbol)
                venstre = node
            elif symbol.slag in _FAKTORSTART:
                self._underforstatt_gange(venstre, symbol, har_deling)
                hoyre = self._potens()
                node = Regning("*", node, hoyre)
                venstre = hoyre
            else:
                return node

    def _blandet(self, node: Node, heltall: Tall, symbol: _Symbol) -> Node:
        """Et blandet tall: heltallet rett før en brøk med tall i teller og nevner."""
        brok = self._potens()
        if not (
            isinstance(brok, Brok)
            and isinstance(brok.teller, Tall)
            and isinstance(brok.nevner, Tall)
        ):
            raise self._feil(symbol, "er ikke en brøk med tall i teller og nevner etter heltallet.")
        blandet = Blandet(heltall, brok)
        if node is heltall:
            return blandet
        if isinstance(node, Regning) and node.hoyre is heltall:
            return Regning(node.tegn, node.venstre, blandet)
        raise self._feil(symbol, "kan ikke leses som et blandet tall her.")  # pragma: no cover

    def _underforstatt_gange(self, venstre: Node, neste: _Symbol, har_deling: bool) -> None:
        forrige = self.symboler[self.pos - 1]
        if neste.slag == "tall":
            raise self._mellom(
                forrige,
                neste,
                "har et tall rett etter noe annet enn et regnetegn. Skriv \\cdot mellom, "
                "eller eksponenten i { }.",
            )
        if har_deling:
            raise self._mellom(
                forrige,
                neste,
                "er underforstått gange etter et deletegn, og det er uklart hva som deles på. "
                "Bruk \\frac{}{} eller parentes.",
            )
        if isinstance(venstre, Tall) and neste.slag == "frac":
            raise self._mellom(
                forrige,
                neste,
                "kan være et blandet tall eller gange. Skriv \\cdot mellom, eller én brøk. "
                "Handler oppgaven om blandede tall, skriv «blandet tall» i teksten.",
            )
        if isinstance(venstre, Bokstav) and neste.slag == "bokstav":
            raise self._mellom(
                forrige,
                neste,
                "er to bokstaver etter hverandre, som kan være et ord, en enhet eller en "
                "funksjon. Skriv \\cdot mellom bokstavene, og enheter i \\text{} sist i leddet.",
            )
        # ADR-112: en bokstav rett før en parentes er gange, som \(3x(2x - 3)\) eleven skriver når
        # en faktor settes utenfor parentes. Bare f, g og h er funksjonsnavn, så \(f(2)\) er
        # fortsatt uleselig, ikke f · 2.
        if isinstance(venstre, Bokstav) and neste.slag == "(" and venstre.navn in FUNKSJONSNAVN:
            raise self._mellom(
                forrige,
                neste,
                "ser ut som en funksjon. Funksjonsnavn er ikke med. Er det gange, skriv \\cdot.",
            )

    def _potens(self) -> Node:
        node = self._potens_uten_prosent()
        symbol = self._neste()
        if symbol.slag != "%":
            return node
        if not isinstance(node, Tall | Parentes):
            raise self._feil(symbol, "står bare rett etter et tall eller en parentes.")
        self._ta()
        return Prosent(node)

    def _potens_uten_prosent(self) -> Node:
        grunntall = self._atom()
        symbol = self._neste()
        if symbol.slag != "^":
            return grunntall
        if isinstance(grunntall, Brok | Rot):
            raise self._feil(
                symbol, "står rett på en brøk eller rot. Sett brøken eller roten i parentes."
            )
        self._ta()
        self._dypere(symbol)
        try:
            eksponent = self._eksponent(symbol)
        finally:
            self.dybde -= 1
        if (neste := self._neste()).slag == "^":
            raise self._feil(neste, "er en potens av en potens. Bruk parentes.")
        return Potens(grunntall, eksponent)

    def _eksponent(self, hatt: _Symbol) -> Node:
        symbol = self._neste()
        if symbol.slag == "{":
            self._ta()
            node = self._uttrykk()
            self._forvent("}", "står der eksponenten skulle sluttet med }.")
            return node
        if symbol.slag == "bokstav":
            self._ta()
            return Bokstav(symbol.verdi)
        if symbol.slag == "tall" and symbol.slutt - symbol.start == 1:
            self._ta()
            return Tall(symbol.verdi)
        if symbol.slag == "tall":
            raise self._mellom(
                hatt, symbol, "hever bare det første tegnet. Skriv eksponenten i { }."
            )
        raise self._feil(symbol, "kan ikke være eksponent uten { }.")

    def _klamme(self, hva: str) -> Node:
        self._forvent("{", f"står der {hva} skulle stått i {{ }}.")
        node = self._uttrykk()
        self._forvent("}", f"står der {hva} skulle sluttet med }}.")
        return node

    def _atom(self) -> Node:
        symbol = self._ta()
        self._dypere(symbol)
        try:
            match symbol.slag:
                case "tall":
                    return Tall(symbol.verdi)
                case "bokstav":
                    return Bokstav(symbol.verdi)
                case "pi":
                    return Pi()
                case "(":
                    innhold = self._uttrykk()
                    lukk = self._neste()
                    if lukk.slag != ")" or lukk.venstre_hoyre != symbol.venstre_hoyre:
                        raise self._mellom(symbol, lukk, "har parenteser som ikke passer sammen.")
                    self._ta()
                    return Parentes(innhold)
                case "frac":
                    teller = self._klamme("telleren")
                    return Brok(teller, self._klamme("nevneren"))
                case "sqrt":
                    indeks: Node | None = None
                    if self._neste().slag == "[":
                        self._ta()
                        indeks = self._uttrykk()
                        self._forvent("]", "står der rotindeksen skulle sluttet med ].")
                    return Rot(self._klamme("det under roten"), indeks)
                case _:
                    self.pos -= 1
                    raise self._feil(
                        symbol,
                        "kommer der det skulle stått et tall, en bokstav eller en parentes.",
                    )
        finally:
            self.dybde -= 1


# ---------------------------------------------------------------------------
# Uttrykksspråket
# ---------------------------------------------------------------------------


def skriv(node: Node) -> str:
    """Uttrykket i uttrykksspråket til regnemotoren, uten mellomrom."""
    match node:
        case Tall(tekst):
            return tekst
        case Bokstav(navn):
            return navn
        case Pi():
            return "pi"
        case Parentes(innhold):
            return f"({skriv(innhold)})"
        case Brok(teller, nevner):
            return f"({skriv(teller)})/({skriv(nevner)})"
        case Rot(radikand, indeks):
            if indeks is None:
                return f"sqrt({skriv(radikand)})"
            return f"root({skriv(radikand)}, {skriv(indeks)})"
        case Potens(grunntall, eksponent):
            return f"{skriv(grunntall)}^({skriv(eksponent)})"
        case Motsatt(ledd):
            return f"-{skriv(ledd)}"
        case Prosent(innhold):
            return f"(({skriv(innhold)})/100)"
        case Blandet(heltall, brok):
            return f"({skriv(heltall)}+{skriv(brok)})"
        case Regning(tegn, venstre, hoyre):
            hoyre_tekst = skriv(hoyre)
            if tegn == "/" and isinstance(hoyre, Brok):
                hoyre_tekst = f"({hoyre_tekst})"
            return f"{skriv(venstre)}{tegn}{hoyre_tekst}"


def _bokstaver(node: Node) -> set[str]:
    match node:
        case Bokstav(navn):
            return {navn}
        case Tall() | Pi():
            return set()
        case Parentes(innhold) | Motsatt(innhold) | Prosent(innhold):
            return _bokstaver(innhold)
        case Brok(a, b) | Potens(a, b) | Regning(_, a, b) | Blandet(a, b):
            return _bokstaver(a) | _bokstaver(b)
        case Rot(radikand, indeks):
            return _bokstaver(radikand) | (set() if indeks is None else _bokstaver(indeks))


def les_tre(latex: str, blandet: bool = False) -> tuple[list[Node], list[str], str | None]:
    """Leddene som trær, relasjonene og en innledende relasjon. Kaster ``Uleselig``.

    Med ``blandet`` er et tall rett før en brøk et blandet tall (en oppgave om blandede tall).
    """
    deler, relasjoner, starter_med = _Leser(latex, blandet).formel()
    if "≠" in relasjoner:
        betingelse = (
            starter_med is None
            and relasjoner == ["≠"]
            and isinstance(deler[0], Bokstav)
            and isinstance(deler[1], Tall)
        )
        if not betingelse:
            raise Uleselig(
                f"Formelen «{latex.strip()}» kan ikke leses: «≠» står bare i en betingelse "
                "med en bokstav og et tall, som \\(x \\ne 0\\)."
            )
    return deler, relasjoner, starter_med


# ---------------------------------------------------------------------------
# Protokollen ``Formelmotor``
# ---------------------------------------------------------------------------


def les_enheter(latex: str, blandet: bool = False) -> list[str | None]:
    """Enheten i ``\\text{}`` eller ``\\mathrm{}`` sist i hvert ledd, eller None for et ledd uten.

    ``\\frac{144}{90} = 1{,}6\\,\\text{timer} = 1{,}6\\,\\text{km}`` gir ``[None, "timer", "km"]``
    (kort 036). Kaster ``Uleselig`` som ``les_formel``.
    """
    leser = _Leser(latex, blandet)
    leser.formel()
    return leser.enheter


def les_formel(latex: str, blandet: bool = False) -> Formel:
    """Leser én formel uten ``\\(`` og ``\\)``. Kaster ``Uleselig``."""
    deler, relasjoner, starter_med = les_tre(latex, blandet)
    bokstaver: set[str] = set()
    for del_ in deler:
        bokstaver |= _bokstaver(del_)
    return Formel(
        deler=[skriv(del_) for del_ in deler],
        relasjoner=relasjoner,  # type: ignore[arg-type]
        starter_med=starter_med,  # type: ignore[arg-type]
        bokstaver=sorted(bokstaver),
    )


_ELLER: Final = re.compile(r"\s*eller\s*")


def les_steg(tekst: str, blandet: bool = False) -> Steglesing:
    """Formlene og teksten mellom dem i en stegtekst. Kaster ikke."""
    formler: list[Formeltreff] = []
    utenfor: list[str] = []
    pos = 0
    while True:
        apne = tekst.find("\\(", pos)
        lukke = tekst.find("\\)", pos)
        if apne == -1 and lukke == -1:
            break
        mellom_slutt = lukke if apne == -1 or (lukke != -1 and lukke < apne) else apne
        mellom = tekst[pos:mellom_slutt]
        etter_eller = bool(formler) and _ELLER.fullmatch(mellom) is not None
        utenfor.append(mellom)
        if mellom_slutt == lukke:
            formler.append(
                Formeltreff(
                    formel=None,
                    uleselig="Teksten har «\\)» uten «\\(» foran.",
                    etter_eller=etter_eller,
                    start=lukke,
                    slutt=lukke + 2,
                )
            )
            pos = lukke + 2
            continue
        slutt = tekst.find("\\)", apne + 2)
        if slutt == -1:
            formler.append(
                Formeltreff(
                    formel=None,
                    uleselig=f"Teksten har «\\(» uten «\\)» etter: «{tekst[apne : apne + 40]}».",
                    etter_eller=etter_eller,
                    start=apne,
                    slutt=len(tekst),
                )
            )
            pos = len(tekst)
            break
        formel: Formel | None = None
        uleselig: str | None = None
        try:
            formel = les_formel(tekst[apne + 2 : slutt], blandet)
        except Uleselig as feil:
            uleselig = feil.melding
        formler.append(
            Formeltreff(
                formel=formel,
                uleselig=uleselig,
                etter_eller=etter_eller,
                start=apne,
                slutt=slutt + 2,
            )
        )
        pos = slutt + 2
    utenfor.append(tekst[pos:])
    return Steglesing(formler=formler, tekst_utenfor=utenfor)
