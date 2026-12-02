"""Grensesnittet til regnemotoren: de typede funksjonene rundt SymPy (kort 007).

Bare typer her. Funksjonene bygges i ``motorer/regnemotor/regning.py`` som
funksjoner på modulnivå, og modulen skal oppfylle protokollen ``Regnemotor``.
mypy ser ikke inn i SymPy (ADR-055), så ingen annen kode kaller SymPy
direkte. Hver funksjon har tester som kjører SymPy-kallene den gjør.

Syntaksen i et uttrykk
----------------------

- Tall med desimalpunktum: ``249.5``. Desimaltall leses eksakt, så ``0.1`` er
  ``1/10``. Brøk skrives ``3/4``.
- Regnetegn: ``+``, ``-``, ``*``, ``/`` og ``^`` for potens. ``**`` er det
  samme som ``^``. Parenteser som vanlig.
- Ingen underforstått gange: ``2x`` og ``2(x+1)`` er ugyldige. Skriv ``2*x``.
- Funksjoner og konstanter: ``sqrt(x)``, ``root(x, n)``, ``abs(x)`` og ``pi``.
  Ingenting annet er kjent.
- Navn: det ``NAVN_MONSTER`` tillater, og ikke et av ``RESERVERTE_NAVN``.
- En likning har nøyaktig ett ``=``.
- Høyst 300 tegn.
- En eksponent skal være et tall med absoluttverdi høyst 100 når verdiene
  er satt inn. ``2^1000`` og ``9^9^9^9`` gir ``Regnefeil`` med koden
  ``uttrykk`` før noe stort regnes ut, så ingen regning kan bruke opp
  minnet.

Uttrykket gis aldri videre til Python som kode. Et uttrykk med ``__``,
punktum etter et navn (``a.b``), ``lambda``, ``import`` eller andre ord som
ikke er tillatt, gir ``Regnefeil`` med koden ``uttrykk`` uten at noe blir
kjørt.

Sammenligning
-------------

Uten ``desimaler`` kreves eksakt likhet: ``0.25`` er lik ``1/4``, og
``0.33`` er ikke lik ``1/3``. Med ``desimaler`` avrundes den utregnede
verdien til så mange desimaler, med 0,5 opp (bort fra null). Et avrundet
svar er et tall: det oppgitte må være et rent desimaltall (valgfritt
fortegn, sifre, og eventuelt punktum og sifre) med høyst så mange
desimaler, og lik den avrundede verdien. 12,56 er ikke lik 12,56 ved én
desimal, og uttrykk, parenteser og brøker (``sqrt(2)``, ``0.2*25``,
``141/100``, ``(0.330)``) er aldri like. Uten ``desimaler`` kan svaret være
en brøk eller et uttrykk.
"""

from collections.abc import Mapping, Sequence
from typing import Annotated, Final, Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

NAVN_MONSTER: Final = r"^[A-Za-z][A-Za-z0-9_]{0,23}$"

#: Navn som ikke kan brukes på en størrelse: funksjonene og konstanten over,
#: og ordene Python reserverer.
RESERVERTE_NAVN: Final = frozenset(
    {
        "sqrt",
        "root",
        "abs",
        "floor",
        "ceil",
        "pi",
        "and",
        "as",
        "assert",
        "async",
        "await",
        "break",
        "class",
        "continue",
        "def",
        "del",
        "elif",
        "else",
        "except",
        "finally",
        "for",
        "from",
        "global",
        "if",
        "import",
        "in",
        "is",
        "lambda",
        "nonlocal",
        "not",
        "or",
        "pass",
        "raise",
        "return",
        "try",
        "while",
        "with",
        "yield",
        "None",
        "True",
        "False",
    }
)

Navn = Annotated[str, StringConstraints(pattern=NAVN_MONSTER)]
Uttrykk = Annotated[str, StringConstraints(min_length=1, max_length=300)]
Desimaler = Annotated[int, Field(ge=0, le=6)]


class Tall(BaseModel):
    """Et tall fra regnemotoren."""

    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    #: SymPy-form, for eksempel ``11/12`` eller ``sqrt(2)``.
    eksakt: str
    #: Ti gjeldende sifre med punktum, slik SymPy skriver dem.
    desimal: str


class Kontroll(BaseModel):
    """Det som gir svaret. Speiler ``KontrollSkjema`` i ``harness/src/kontrakt/levering.ts``.

    Med ``type="uttrykk"`` er ``ukjent`` None. Med ``type="likning"`` har
    ``uttrykk`` nøyaktig ett ``=``, og ``ukjent`` er satt. Ellers gir
    ``kontroller`` en ``Regnefeil`` med koden ``uttrykk``.
    """

    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    type: Literal["uttrykk", "likning"]
    uttrykk: Uttrykk
    ukjent: Navn | None


class Kontrollresultat(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    like: bool
    #: Den utregnede verdien, eller løsningene sortert stigende.
    beregnet: list[Tall]


Feilkode = Literal["uttrykk", "navn", "ikke_tall"]


class Regnefeil(Exception):
    """Det som ble bedt om, kan ikke regnes.

    - ``uttrykk``: uttrykket følger ikke syntaksen over.
    - ``navn``: et navn har ingen verdi, er reservert, eller en verdi har navn i seg.
    - ``ikke_tall``: resultatet er ikke et reelt tall, for eksempel ved deling på null.

    ``melding`` er på norsk og går til skriveren. Den har ikke sporing fra
    Python eller tekst fra SymPy som skriveren ikke kan bruke.
    """

    def __init__(self, kode: Feilkode, melding: str) -> None:
        super().__init__(melding)
        self.kode: Feilkode = kode
        self.melding: str = melding


class Regnemotor(Protocol):
    """Funksjonene i ``motorer/regnemotor/regning.py``.

    ``verdier`` er navn og verdi. En verdi er et uttrykk uten navn. Alle
    funksjonene kaster ``Regnefeil`` når de ikke kan regne, og ingenting
    annet ved feil i det de får inn.
    """

    def regn(self, uttrykk: str, verdier: Mapping[str, str]) -> Tall:
        """Regner ut uttrykket med verdiene satt inn."""
        ...

    def los(self, likning: str, ukjent: str, verdier: Mapping[str, str]) -> list[Tall]:
        """Alle reelle løsninger, sortert stigende. Tom liste når det ikke finnes noen."""
        ...

    def kontroller(
        self,
        kontroll: Kontroll,
        oppgitt: Sequence[str],
        desimaler: int | None,
        verdier: Mapping[str, str],
    ) -> Kontrollresultat:
        """Regner ``kontroll`` og sammenligner med ``oppgitt`` som beskrevet øverst.

        For en likning er det likt når ``oppgitt`` har de samme løsningene, i
        hvilken som helst rekkefølge og uten gjentakelser.
        """
        ...
