r"""Regnemotoren i port versjon 2 (kort 016).

Bare typer her. Hver protokoll bygges i sin egen modul av sitt eget kort, så
kortene kan bygges samtidig:

=============================  ===================  =========================
Protokoll                      Modul                Kort
=============================  ===================  =========================
``RegningV2``                  ``regning_v2.py``    ``port2-tall``, så
                                                    ``statistikk``
``Statistikk``                 ``statistikk.py``    ``statistikk``
``FormelITeksten``             ``formel_i_teksten`` ``formel-lesing``
``Losningsforslag``            ``losningsforslag``  ``losningsforslag``
``Enheter``                    ``enheter.py``       ``enheter``
=============================  ===================  =========================

Bare ``regning.py`` importerer SymPy (``test_motorgrensen.py``). Trenger et
kort nye SymPy-kall, for eksempel for å avgjøre om to uttrykk er like for
alle verdier, legges de i ``regning.py`` etter at kort 012 er flettet, eller
i en ny fil i ``motorer/regnemotor/`` som kortet fører inn i ``TILLATT``.
Syntaksen og sammenligningen er de samme som i ``grensesnitt.py``. Alle
funksjonene kaster ``Regnefeil`` derfra, eller ``Uleselig`` fra
``motorer/regelmotor/grensesnitt.py``.

Datasett og statistikk
----------------------

Et datasett har et navn, verdier og eventuelt frekvenser
(``harness/src/kontrakt/v2/levering.ts``). Navnet kan bare stå som
argument til en av funksjonene under. Alt regnes eksakt. Med frekvenser
telles hver verdi så mange ganger.

- ``sum(d)``, ``antall(d)``, ``gjennomsnitt(d)``
- ``median(d)``: midtverdien i sortert rekkefølge, eller gjennomsnittet av
  de to midterste når antallet er partall.
- ``typetall(d)``: verdien som forekommer flest ganger. Har flere verdier
  like mange, er alle typetall. Da kan ``typetall(d)`` bare være hele
  kontrollen, og svaret har alle verdiene. Ellers er det ``Regnefeil``.
- ``maks(d)``, ``min(d)``, ``variasjonsbredde(d)`` (største minus minste).

Funksjonsnavnene og datasettnavnene kan ikke brukes i ``gitt``
(``RESERVERTE_NAVN_V2``).

Formelen i teksten
------------------

``formel_i_teksten`` leser den ene formelen i en deloppgavetekst med
``les_formel``. Har teksten ingen eller flere formler, er den ``Uleselig``.
Uten ``ukjent`` er formelen ett ledd uten bokstaver, og verdien er svaret.
Med ``ukjent`` er formelen én likning der den ukjente er eneste bokstav, og
svaret er alle reelle løsninger. Sammenligningen med ``oppgitt`` er som i
``kontroller``.

Løsningsforslaget
-----------------

``kontroller_losningsforslag`` kontrollerer stegene i alle deloppgavene i
én levering, i rekkefølge, så verdier fra tidligere deloppgaver kan brukes.
Formlene leses med ``les_steg`` og ``les_formel``, tallene utenfor dem med
``les_tall``. Et *ledd* er det mellom to relasjoner (``=``, ``≈``). Kodene
er funnkodene i ``harness/src/kontrakt/v2/port.ts``.

For alle typer:

- En formel som ikke kan leses: ``formel_uleselig``. Steget kontrolleres
  ikke videre.
- En formel med ett ledd og ingen relasjon, for eksempel ``\(x\)`` i «La
  \(x\) være antall kilometer.», er et navn og har ikke innhold.
- En betingelse, ``\(x \ne 0\)``, er ikke et ledd i kjeden. Verdien kan
  ikke være i svaret, ellers ``likning``. Den kontrolleres mot svaret og
  teller som innhold.
- En bokstav som ikke er ``ukjent`` eller i ``storrelser``: ``bokstav``.
- Tall i teksten utenfor formlene, unntatt i ``liste`` og ``tekst``: hvert
  er lik verdien til et ledd i en formel i steget, avrundet til så mange
  desimaler som tallet har, eller lik verdien av et uttrykk i
  ``forklaring``. Hvert uttrykk i ``forklaring`` gir et tall som står der.
  Ellers ``tall_i_steget``.
- Tellingen: ``kontrollert`` når en regel under sammenlignet noe med
  innhold. En formel med ett ledd, eller der alle leddene er det samme
  tallet, har ikke innhold. ``uten_regning`` for et ``tekst``-steg uten
  funn. Ellers ``ukontrollert``, med funnet ``tomt_steg``.

``regning``:

- Hver formel er en kjede av ledd. Bare det første leddet kan ha en
  bokstav, og da er det bokstaven alene: en størrelse eller den ukjente som
  får verdien til leddet etter.
- ``=``: leddene på hver side er eksakt like. ``≈``: leddet til høyre er et
  desimaltall med k desimaler, og leddet til venstre avrundet til k
  desimaler (0,5 opp) er likt det. Ellers ``regning``.
- En formel som starter med en relasjon, fortsetter fra det siste leddet i
  formelen før, i steget eller i steget før.
- Opphav: hvert tall i det første leddet uten bokstav i en formel som ikke
  starter med en relasjon, finnes i elevteksten (reglene i regelmotoren),
  er den eksakte verdien til et tidligere ledd i oppgaven, et tidligere
  svar eller en størrelse, eller er et omregningstall. Tallene
  sammenlignes uten fortegn, som i ``tall``. Ellers ``opphav``.
  Leddene etter er kontrollert ved likheten og trenger ikke opphav. Et
  første ledd med samme verdi som et tidligere ledd i oppgaven er en
  gjentakelse og trenger heller ikke opphav (f1-05:
  ``\frac{6}{8}+\frac{5}{8}−\frac{4}{8}=\frac{7}{8}``).

``likning``:

- Formlene i steget tas i rekkefølge. Formler med bare «eller» mellom seg
  er ett ledd i kjeden: unionen av løsningsmengdene. Ellers er hver formel
  sitt eget ledd.
- I en likningsformel kan bare de to første leddene ha den ukjente. Ledd
  etter det andre er uten bokstaver og kontrolleres som i ``regning``.
- Løsningsmengden er de reelle løsningene for den ukjente, med verdiene til
  størrelsene satt inn, og bare de positive når ``ukjent_positiv`` er sann.
- Hvert ledd har samme løsningsmengde som leddet før. Det første leddet i
  det første likningssteget sammenlignes med ``start``. Er ``start`` null,
  begynner kjeden der. En formel som er sann for alle verdier, eller en tom
  mengde når svaret ikke er tomt: ``likning``.
- Et ledd med funn hoppes over: neste ledd sammenlignes med leddet før det.
  Én feil gir da ett funn, der feilen er.

``gren``:

- Følger det siste likningsleddet før grenene, forelderen, for eksempel
  ``(x − 6)(x + 2) = 0`` eller ``2x − 6 = 0`` «eller» ``x + 4 = 0``.
- Første ledd i grenen har en løsningsmengde som ikke er tom, og som er en
  delmengde av forelderens. Leddene etter i grenen har samme
  løsningsmengde som leddet før, som i ``likning``.
- Grenene rett etter forelderen ender til sammen i nøyaktig forelderens
  løsningsmengde. Neste likningssteg sammenlignes med den. Ellers ``gren``
  på steget etter grenene. Har en gren funn, kontrolleres ikke dette, og
  neste likningssteg sammenlignes med forelderen.

``omforming``:

- Hver formel er en kjede der leddene er like for alle verdier av
  bokstavene, som leveringskontrakten sier (``levering.ts``, ``omforming``):
  like der begge er definert, og definert for de samme verdiene. Så
  ``(x − 6)/(x − 6) = 1`` er ikke en omforming. Uten bokstaver er det
  likhet som i ``regning``, uten opphav. Ellers ``omforming``.

``liste``:

- Tallene i steget, i rekkefølge, er verdiene i datasettet ``datasett``
  like mange ganger hver, i rekkefølgen ``rekkefolge`` sier. Ellers
  ``liste``.

``tekst``:

- Ingen sifre utenfor formlene, og ingen formel med relasjon. Ellers
  ``tomt_steg``.

Siste steg:

- Svar med én verdi: det siste leddet i den siste formelen, eller et
  likningsledd på løst form (den ukjente alene på én side, et ledd uten
  bokstaver på den andre), eller uten formel den siste verdien i
  ``forklaring``, er lik svaret med svarets ``desimaler``.
- Svar med flere verdier: det siste leddet er på løst form, med «eller»
  mellom, og har svarets løsninger.
- Tomt svar: det siste leddet har tom løsningsmengde.
- Ellers ``siste_steg`` på det siste steget.

Regningen i del 1 (kort 041, ADR-090):

- Bare når ``prove_del`` er 1. Reglene står i ``gangetabell.py`` (ADR-090).
- Hvert gange- og delesteg i formlene i steget, i ``forklaring`` og i teksten utenfor formlene
  som porten avviser (begge tallene har minst to gjeldende siffer og ett av dem har tre eller
  flere, eller en deling som ikke går opp og er rundet av): ``gangetabell``, med steget,
  regnestykket, grunnen, regelen og en annen vei. En størrelse som har fått verdien sin i et
  steg før, er tallet. Regnestykker som står trykt i formlene i oppgaveteksten, får også
  tosifret · tosifret.
- Andre avvik fra regelen (``gange``, ``divisjon``, ``potens``), røtter, pluss og minus med
  desimaltall, og det som ikke kan leses, gir ikke funn. De står i ``maalinger`` i resultatet
  for steget.
- ``gangetabell`` endrer ikke tellingen, og et steg uten innhold får ``tomt_steg`` som før.
- Et steg med ``formel_uleselig`` eller ``bokstav`` kontrolleres ikke for del 1.

Funnene i et steg kommer i rekkefølgen kodene har i ``Stegfunnkode``, og
innenfor en kode i rekkefølgen i teksten. ``tall_i_steget`` gir ett funn per
tall som ikke er forklart, og ett per uttrykk i ``forklaring`` som ikke gir
et tall der.

Enheter
-------

``enhet`` regner dimensjonen til kontrollen fra enhetene i ``gitt`` og
sammenligner med dimensjonen til svarets enhet. Grunnenhetene er lengde,
tid, masse, penger, antall og temperatur. Kjente enheter er ordlisten i
``enheter.json`` (kort 042): hver enhet med dimensjon, skala og alle
skrivemåtene, og sammensatte med ``/`` eller «per», for eksempel ``km/h`` og
``kr/km``. ``%``, tellende enheter og en enhet som mangler, er uten
dimensjon. Et datasett har sin enhet, og en statistikkfunksjon gir den,
unntatt ``antall``, som er uten. ``svar_a`` … har enheten til svaret. Pluss
og minus krever samme dimensjon, og en eksponent må være uten. ``like`` er
null når en enhet ikke er kjent, eller pluss og minus møter ulike dimensjoner, og
``grunn`` sier da hvilket ledd eller hvilken enhet (kort 042). Skala (cm mot
m) er samme dimensjon og fanges bare når to ledd legges sammen (kort 036).

``omregning`` (kort 042) avgjør om regnestykket i en formel i et steg gir en
enhet med riktig dimensjon og skala, når hvert tall er en størrelse med samme
verdi eller et rent tall (``enheter.py``).
"""

from collections.abc import Mapping, Sequence
from fractions import Fraction
from typing import Annotated, Final, Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field

from motorer.regnemotor.grensesnitt import (
    RESERVERTE_NAVN,
    Desimaler,
    Kontroll,
    Kontrollresultat,
    Navn,
    Tall,
    Uttrykk,
)

STATISTIKKFUNKSJONER: Final = frozenset(
    {
        "sum",
        "antall",
        "gjennomsnitt",
        "median",
        "typetall",
        "maks",
        "min",
        "variasjonsbredde",
        # ADR-112: frekvens(d, v), antallet ganger v står i d.
        "frekvens",
    }
)

RESERVERTE_NAVN_V2: Final = RESERVERTE_NAVN | STATISTIKKFUNKSJONER

Bokstav = Annotated[str, Field(pattern=r"^[A-Za-z]$")]

#: Formen til et svar i ``port2-v2`` (``SvarformSkjema`` i ``levering-v2.ts``, ADR-112).
Svarform = Literal["tall", "uttrykk", "forenklet", "faktorisert"]


class _Modell(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Datasett(_Modell):
    """Speiler ``DatasettSkjema`` i ``harness/src/kontrakt/v2/levering.ts``."""

    navn: Navn
    verdier: Annotated[list[Uttrykk], Field(min_length=1, max_length=60)]
    #: Tom, eller like lang som ``verdier``.
    frekvenser: Annotated[list[Uttrykk], Field(max_length=60)]
    enhet: Annotated[str, Field(min_length=1, max_length=20)] | None


class Tabell(_Modell):
    """Speiler ``TabellSkjema`` i ``harness/src/kontrakt/v2/levering.ts``."""

    overskrift: str | None
    kolonner: Annotated[list[str], Field(min_length=1, max_length=8)]
    rader: Annotated[list[list[str]], Field(min_length=1, max_length=30)]


class Steg(_Modell):
    """Speiler ``StegV2Skjema`` i ``harness/src/kontrakt/v2/levering-v2.ts``.

    ``tabell`` (ADR-119, ADR-120): nøyaktig én tabell når ``type`` er ``tabell``, ellers tom eller
    utelatt. Inngangene er raden eller kolonnen med overskriften først, og de andre tallcellene,
    lest rad for rad, er tallsvarene i deloppgaven i rekkefølge.
    """

    tekst: Annotated[str, Field(min_length=1, max_length=3000)]
    type: Literal["regning", "likning", "gren", "omforming", "liste", "tekst", "tabell"]
    forklaring: Annotated[list[Uttrykk], Field(max_length=4)]
    datasett: Navn | None
    rekkefolge: Literal["stigende", "synkende", "som_i_teksten"] | None
    tabell: Annotated[list[Tabell], Field(max_length=1)] | None = None


Stegfunnkode = Literal[
    "formel_uleselig",
    "bokstav",
    "regning",
    "likning",
    "gren",
    "omforming",
    "liste",
    "opphav",
    "tall_i_steget",
    "tomt_steg",
    "siste_steg",
    "gangetabell",
]


class Stegfunn(_Modell):
    kode: Stegfunnkode
    #: Til skriveren, på norsk. Viser formelen eller tallet, og det motoren fikk.
    melding: str


class Regnemaaling(_Modell):
    """Regning i del 1 som måles, men ikke avvises (ADR-090, ``gangetabell.py``).

    ``gange``, ``divisjon`` og ``potens`` er avvik fra regelen. ``rot`` og ``desimaltall`` føres
    for hver rot og hver sum eller differanse med desimaltall. ``ikke_lest``: det leseren ikke
    kunne dømme.
    """

    slag: Literal["gange", "divisjon", "potens", "rot", "desimaltall", "ikke_lest"]
    #: Regnestykket slik det ble lest, med tallene: «91 : 13 = 7».
    regning: Annotated[str, Field(min_length=1, max_length=300)]
    grunn: Annotated[str, Field(min_length=1, max_length=600)]


class Stegresultat(_Modell):
    telling: Literal["kontrollert", "uten_regning", "ukontrollert"]
    funn: list[Stegfunn]
    #: Bare i del 1 (kort 041). Tom ellers.
    maalinger: list[Regnemaaling] = Field(default_factory=list)


class Navngitt(_Modell):
    """Et svar med navn, som ``svar_a1``, og verdien."""

    navn: Navn
    verdi: Uttrykk


class Svardel(_Modell):
    """Et svar med formen ``tall`` som ikke er det siste i deloppgaven (``port2-v2``)."""

    verdi: Annotated[list[Uttrykk], Field(max_length=4)]
    desimaler: Desimaler | None
    #: ADR-194: kontrollen som gir svaret, når den er et uttrykk. Et avrundet svar bindes bare av
    #: et ledd eller en forklaring som er kontrollens eksakte verdi.
    kontroll: Uttrykk | None = None


class Deloppgavesteg(_Modell):
    """Det løsningsforslaget trenger fra én deloppgave.

    ``start`` er likningen stegene begynner fra. Med kontrollen ``likning``
    er det ``uttrykk`` i kontrollen, og navnene får verdiene i ``verdier``.
    Med ``formelen_i_teksten`` og ``ukjent`` er det formelen i
    deloppgaveteksten slik den står, med ``\\(`` og ``\\)``:
    ``kontroller_losningsforslag`` leser den selv, i samme kall, med de samme
    reglene som ``formel_i_teksten`` (eieren, kortet ``losningsforslag``).
    Null når kontrollen er et uttrykk. ``svar`` er svaret skriveren oppga.
    Har det én verdi, er det ``svar_a`` … for deloppgavene etter.
    """

    steg: Annotated[list[Steg], Field(min_length=1, max_length=12)]
    ukjent: Bokstav | None
    ukjent_positiv: bool
    storrelser: Annotated[list[Bokstav], Field(max_length=4)]
    start: Uttrykk | None
    svar: Annotated[list[Uttrykk], Field(max_length=4)]
    desimaler: Desimaler | None
    #: ``port2-v2`` (ADR-112). ``svar`` og ``desimaler`` er det siste svaret, og det siste steget
    #: gir det. ``svarform`` og ``variabler`` hører til det svaret: med ``variabler`` er
    #: bokstavene deklarert for omforminger, og det siste leddet er et uttrykk som er likt svaret.
    #: Hvert svar i ``andre_svar`` er det siste leddet i en formel i et av stegene.
    #: ``navngitte`` er navnene deloppgaven gir til de neste. Uten feltene er alt som før.
    svarform: Svarform = "tall"
    variabler: Annotated[list[Bokstav], Field(max_length=4)] = Field(default_factory=list)
    andre_svar: Annotated[list[Svardel], Field(max_length=7)] = Field(default_factory=list)
    navngitte: Annotated[list[Navngitt], Field(max_length=8)] | None = None
    #: ADR-120 (review F3): for hvert tallsvar, verdiene av navnene i gitt bare det svarets
    #: kontroll bruker. Inngangen til cellen med svaret er en av dem.
    tabellinnganger: Annotated[list[list[Uttrykk]], Field(max_length=8)] | None = None
    #: ADR-194 (sluttreview runde 2, T4): kontrollen som gir det siste svaret, når den er et
    #: uttrykk. Et svar som bare bindes avrundet, må være kontrollens eksakte verdi: ``9/7`` er
    #: ikke svaret 1,3 når kontrollen er ``4/3``.
    kontroll: Uttrykk | None = None


class FormelITekstenResultat(_Modell):
    #: Formelen slik den ble lest, i uttrykksspråket.
    lest: str
    like: bool
    beregnet: list[Tall]


class Enhetsresultat(_Modell):
    like: bool | None
    kontroll_dimensjon: str | None
    svar_dimensjon: str | None
    #: Når ``like`` er None: hvorfor dimensjonen ikke kan avgjøres, når det er kjent (kort 042).
    grunn: str | None = None


class RegningV2(Protocol):
    """``regning_v2.py``: som ``Regnemotor`` i ``grensesnitt.py``, med datasett.

    ``kortet port2-tall`` bygger modulen med ``data`` som må være tom.
    ``statistikk`` legger til datasettene etterpå.
    """

    def regn(self, uttrykk: str, verdier: Mapping[str, str], data: Sequence[Datasett]) -> Tall: ...

    def los(
        self,
        likning: str,
        ukjent: str,
        positiv: bool,
        verdier: Mapping[str, str],
        data: Sequence[Datasett],
    ) -> list[Tall]: ...

    def kontroller(
        self,
        kontroll: Kontroll,
        oppgitt: Sequence[str],
        desimaler: int | None,
        verdier: Mapping[str, str],
        data: Sequence[Datasett],
    ) -> Kontrollresultat: ...


class Statistikk(Protocol):
    """``statistikk.py``."""

    def beregn(self, funksjon: str, datasett: Datasett) -> list[Fraction]:
        """Verdien, eller alle typetallene.

        ``Regnefeil`` med koden ``uttrykk`` ved ukjent funksjon.
        """
        ...


class FormelITeksten(Protocol):
    """``formel_i_teksten.py``."""

    def formel_i_teksten(
        self,
        tekst: str,
        ukjent: str | None,
        oppgitt: Sequence[str],
        desimaler: int | None,
        variabler: Sequence[str] = (),
        form: str = "tall",
    ) -> FormelITekstenResultat: ...


class Losningsforslag(Protocol):
    """``losningsforslag.py``."""

    def kontroller_losningsforslag(
        self,
        deloppgaver: Sequence[Deloppgavesteg],
        elevtekster: Sequence[str],
        verdier: Mapping[str, str],
        data: Sequence[Datasett],
        prove_del: Literal[1, 2] | None = None,
    ) -> list[list[Stegresultat]]:
        """Én liste per deloppgave, med ett resultat per steg.

        ``prove_del`` er delen av prøven oppdraget er i (kort 041). Med 1 kontrolleres
        regningen i del 1. Med 2 eller ``None`` er resultatet som før kort 041.
        """
        ...


class Enheter(Protocol):
    """``enheter.py``."""

    def enhet(
        self, kontroll: str, enheter: Mapping[str, str | None], svar_enhet: str | None
    ) -> Enhetsresultat: ...

    def omregning(
        self, formel: str, storrelser: Sequence[tuple[str, str]], enhet: str
    ) -> bool | None: ...

    def skalafeil(
        self,
        formel: str,
        storrelser: Sequence[tuple[str, str]],
        enhet: str,
        antall: Sequence[str] = (),
        tekster: Sequence[str] = (),
    ) -> bool: ...
