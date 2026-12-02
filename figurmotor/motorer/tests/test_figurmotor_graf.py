"""Byggerens tester for figurmotoren (kortet ``figurmotor-graf``, klasse B).

Punktene i ``utvikling/kort/utkast-prove/figurmotor-graf-akseptanse.md`` står
ved testene. Punkt 6 prøves i ``harness/test/figurmotor-graf.test.ts``.
"""

import json
import re
import subprocess
import sys
from collections.abc import Callable
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest

from motorer.figurmotor import tegning
from motorer.figurmotor.grensesnitt import (
    Elevtekst,
    Figurfeil,
    Figurmotor,
    Graf,
    Graffunksjon,
    Grafpunkt,
    LesbartPunkt,
    Losningssvar,
    Tegning,
)
from motorer.regnemotor import funksjon, regning
from motorer.regnemotor.grensesnitt import Regnefeil

ROT = Path(__file__).resolve().parents[2]
EKSEMPLER = ROT / "motorer" / "bro" / "eksempler_figur"

# mypy sjekker at modulen oppfyller protokollen.
_MOTOR: Figurmotor = tegning


def graf(**endringer: Any) -> Graf:
    """Grafen i akseptansen punkt 1, med endringene."""
    data: dict[str, Any] = {
        "x_min": "-3",
        "x_maks": "4",
        "x_steg": "1",
        "y_min": "-4",
        "y_maks": "8",
        "y_steg": "1",
        "x_navn": "x",
        "y_navn": "y",
        "funksjoner": [
            {
                "navn": "f",
                "uttrykk": "2*x + 1",
                "fra": "-2",
                "til": "3",
                "merke": r"\(f(x) = 2x + 1\)",
            }
        ],
        "punkter": [{"navn": "A", "x": "1", "y": "3", "vis_koordinater": True}],
    }
    data.update(endringer)
    return Graf.model_validate(data)


def funksjon_(uttrykk: str, fra: str = "-2", til: str = "3", **resten: Any) -> dict[str, Any]:
    return {"navn": "f", "uttrykk": uttrykk, "fra": fra, "til": til, "merke": None, **resten}


def feil_fra(g: Graf) -> Figurfeil:
    with pytest.raises(Figurfeil) as fanget:
        tegning.tegn_graf(g)
    return fanget.value


def kommentarer(svg: str) -> list[str]:
    """Teksten i figuren: matplotlib skriver hver tekst som en kommentar ved kurvene."""
    return re.findall(r"<!-- (.*?) -->", svg)


# ---------------------------------------------------------------------------
# Punkt 1: SVG-en
# ---------------------------------------------------------------------------


def test_svg_har_ingen_skript_og_ingen_lenker_ut() -> None:
    svg = tegning.tegn_graf(graf()).svg
    assert svg.lstrip().startswith("<?xml") or svg.lstrip().startswith("<svg")
    assert "<svg" in svg and svg.rstrip().endswith("</svg>")
    lav = svg.lower()
    for forbudt in ("<script", "<!doctype", "<image", "<foreignobject", "<metadata", "<iframe"):
        assert forbudt not in lav, forbudt
    assert re.search(r"\son[a-z]+\s*=", lav) is None
    lenker = re.findall(r'(?:href|src)\s*=\s*"([^"]*)"', svg)
    assert lenker, "glyfene er interne lenker, så listen er ikke tom"
    assert all(lenke.startswith("#") for lenke in lenker)
    assert all(u.startswith("#") for u in re.findall(r"url\(\s*([^)]*)\)", svg))
    assert "rdf:resource" not in svg


def test_svg_har_aksenavnene_merket_og_tallene_paa_aksene() -> None:
    tekster = kommentarer(tegning.tegn_graf(graf()).svg)
    for tekst in ("x", "y", "$f(x) = 2x + 1$", "A(1, 3)", "−3", "4", "−4", "8", "0"):
        assert tekst in tekster, tekst
    lange = graf(x_navn="tid (timer)", y_navn="pris (kr)")
    tekster = kommentarer(tegning.tegn_graf(lange).svg)
    assert "tid (timer)" in tekster and "pris (kr)" in tekster


def test_med_steg_en_halv_har_tallene_desimalkomma() -> None:
    tekster = kommentarer(tegning.tegn_graf(graf(x_steg="0.5", y_steg="0.5")).svg)
    for tekst in ("0,5", "−0,5", "1,5", "−2,5", "3,5", "7,5", "−3,5"):
        assert tekst in tekster, tekst
    assert not any("." in t for t in tekster if re.fullmatch(r"[−0-9.,]+", t))


def test_samme_graf_gir_samme_svg() -> None:
    forste = tegning.tegn_graf(graf())
    andre = tegning.tegn_graf(graf())
    assert forste == andre
    to_funksjoner = graf(
        funksjoner=[funksjon_("2*x + 1"), funksjon_("-x^2 + 4", navn="g", merke=r"\(g\)")]
    )
    assert tegning.tegn_graf(to_funksjoner).svg == tegning.tegn_graf(to_funksjoner).svg


def test_samme_graf_gir_samme_svg_i_to_prosesser() -> None:
    foresporsel = (EKSEMPLER / "01-linje-med-punkt.foresporsel.json").read_text(encoding="utf-8")
    svar = [json.loads(kjor(foresporsel).stdout) for _ in range(2)]
    assert svar[0] == svar[1]
    assert svar[0]["tegning"]["svg"] == tegning.tegn_graf(graf()).svg


# ---------------------------------------------------------------------------
# Punkt 2: lesbare_punkter og beskrivelsen
# ---------------------------------------------------------------------------


def test_lesbare_punkter_og_beskrivelsen() -> None:
    resultat = tegning.tegn_graf(graf())
    forventet = [(-2, -3), (-1, -1), (0, 1), (1, 3), (2, 5), (3, 7)]
    assert resultat.lesbare_punkter == [
        LesbartPunkt(funksjon="f", x=str(x), y=str(y)) for x, y in forventet
    ]
    for x, y in forventet:
        tekst = f"({x}, {y})".replace("-", "−")
        assert tekst in resultat.beskrivelse, tekst
    assert "A(1, 3)" in resultat.beskrivelse
    assert "«x»" in resultat.beskrivelse and "«y»" in resultat.beskrivelse
    assert r"«\(f(x) = 2x + 1\)»" in resultat.beskrivelse
    assert "fra −3 til 4" in resultat.beskrivelse and "fra −4 til 8" in resultat.beskrivelse
    assert "steg 1" in resultat.beskrivelse


def test_uttrykket_staar_ikke_i_beskrivelsen_uten_merke() -> None:
    resultat = tegning.tegn_graf(graf(funksjoner=[funksjon_("2*x + 1")]))
    assert "2*x" not in resultat.beskrivelse and "2x" not in resultat.beskrivelse
    assert "uten merke" in resultat.beskrivelse
    assert len(resultat.lesbare_punkter) == 6


def test_punkt_uten_koordinater_og_koordinater_med_desimaler() -> None:
    resultat = tegning.tegn_graf(
        graf(
            punkter=[
                {"navn": "A", "x": "0.5", "y": "2", "vis_koordinater": True},
                {"navn": "B", "x": "2", "y": "5", "vis_koordinater": False},
            ]
        )
    )
    assert "A(0,5; 2)" in resultat.beskrivelse
    assert (
        "Punktet B er markert der rutenettet krysser i (2, 5). Koordinatene står ikke ved punktet."
        in resultat.beskrivelse
    )
    assert LesbartPunkt(funksjon="B", x="2", y="5") in resultat.lesbare_punkter
    assert not any(p.funksjon == "A" for p in resultat.lesbare_punkter)
    assert resultat.elevtekst[-2:] == [
        Elevtekst(sti="/punkter/0", tekst="A(0,5; 2)"),
        Elevtekst(sti="/punkter/1", tekst="B"),
    ]
    assert "A(0,5; 2)" in kommentarer(resultat.svg)


def test_to_punkter_uten_koordinater_paa_ulike_steder_beskrives_ulikt() -> None:
    # Sluttreview 1, funn 2: A = (2, 3) og A = (4, 1) ga samme beskrivelse, og en figur med
    # bare punkter ga ingen lesbare punkter.
    def med(x: str, y: str) -> Tegning:
        return tegning.tegn_graf(
            graf(funksjoner=[], punkter=[{"navn": "A", "x": x, "y": y, "vis_koordinater": False}])
        )

    en, to = med("2", "3"), med("4", "1")
    assert en.beskrivelse != to.beskrivelse
    assert "der rutenettet krysser i (2, 3)" in en.beskrivelse
    assert en.lesbare_punkter == [LesbartPunkt(funksjon="A", x="2", y="3")]
    utenfor = med("2.5", "3")
    assert "i (2,5; 3), ikke der rutenettet krysser" in utenfor.beskrivelse
    assert utenfor.lesbare_punkter == []
    # Codex: en brøk uten endelig desimalutvikling kan tegnes når koordinatene ikke vises.
    assert "i (1/3; 2), ikke der rutenettet krysser" in med("1/3", "2").beskrivelse


def test_lesbare_punkter_er_eksakte_og_bare_paa_rutenettet() -> None:
    # 0,5*x^2 treffer en strek i y bare for partall x. sqrt(x) treffer for 0, 1 og 4.
    resultat = tegning.tegn_graf(
        graf(
            y_min="-1",
            funksjoner=[
                funksjon_("0.5*x^2", fra="-3", til="3"),
                funksjon_("sqrt(x)", fra="0", til="4", navn="g"),
            ],
            punkter=[],
        )
    )
    assert [(p.funksjon, p.x, p.y) for p in resultat.lesbare_punkter] == [
        ("f", "-2", "2"),
        ("f", "0", "0"),
        ("f", "2", "2"),
        ("g", "0", "0"),
        ("g", "1", "1"),
        ("g", "4", "2"),
    ]


def test_lesbare_punkter_utenfor_y_vinduet_er_ikke_med() -> None:
    resultat = tegning.tegn_graf(graf(funksjoner=[funksjon_("x^2", fra="-3", til="3")]))
    # (±3, 9) er over y_maks = 8.
    assert [(p.x, p.y) for p in resultat.lesbare_punkter] == [
        ("-2", "4"),
        ("-1", "1"),
        ("0", "0"),
        ("1", "1"),
        ("2", "4"),
    ]


def test_elevtekst_er_merkene_og_aksenavnene_med_stien() -> None:
    resultat = tegning.tegn_graf(graf())
    assert [(e.sti, e.tekst) for e in resultat.elevtekst] == [
        ("/x_navn", "x"),
        ("/y_navn", "y"),
        ("/funksjoner/0/merke", r"\(f(x) = 2x + 1\)"),
        ("/punkter/0", "A(1, 3)"),
    ]


# ---------------------------------------------------------------------------
# Punkt 3, 4 og 5: feilene
# ---------------------------------------------------------------------------

U = "/funksjoner/0/uttrykk"

FEIL: list[tuple[str, Callable[[], Graf], str, str]] = [
    ("vindu", lambda: graf(x_min="4"), "/x_maks", "større enn"),
    ("vindu", lambda: graf(y_min="9"), "/y_maks", "større enn"),
    ("vindu", lambda: graf(x_steg="0"), "/x_steg", "større enn null"),
    ("vindu", lambda: graf(y_steg="-1"), "/y_steg", "større enn null"),
    ("vindu", lambda: graf(x_min="-40", x_maks="1"), "/x_steg", "Høyst 40"),
    ("vindu", lambda: graf(y_steg="1/3"), "/y_steg", "desimaltall"),
    ("uttrykk", lambda: graf(funksjoner=[funksjon_("2x + 1")]), U, "*"),
    ("uttrykk", lambda: graf(x_min="a"), "/x_min", "«a»"),
    ("uttrykk", lambda: graf(y_maks="sqrt(2)"), "/y_maks", "rasjonalt"),
    ("uttrykk", lambda: graf(funksjoner=[funksjon_("x^x", fra="1")]), U, "x"),
    (
        "uttrykk",
        lambda: graf(funksjoner=[funksjon_("x", merke=r"\(\frac{1}\)")]),
        "/funksjoner/0/merke",
        "kan ikke settes",
    ),
    ("uttrykk", lambda: graf(x_navn=r"tid \(t"), "/x_navn", "i par"),
    (
        "uttrykk",
        lambda: graf(punkter=[{"navn": "A", "x": "1/3", "y": "1", "vis_koordinater": True}]),
        "/punkter/0",
        "desimaltall",
    ),
    (
        "udefinert",
        lambda: graf(funksjoner=[funksjon_("x^0.5", fra="-1")]),
        U,
        "negativt",
    ),
    ("udefinert", lambda: graf(funksjoner=[funksjon_("1/x")]), U, "x = 0"),
    (
        "udefinert",
        lambda: graf(funksjoner=[funksjon_("(-2)^x")]),
        U,
        "positivt",
    ),
    (
        "utenfor",
        lambda: graf(funksjoner=[funksjon_("x", fra="-4")]),
        "/funksjoner/0/fra",
        "utenfor",
    ),
    ("utenfor", lambda: graf(funksjoner=[funksjon_("x", til="5")]), "/funksjoner/0/til", "utenfor"),
    (
        "utenfor",
        lambda: graf(funksjoner=[funksjon_("x", fra="2", til="2")]),
        "/funksjoner/0/til",
        "større",
    ),
    (
        "utenfor",
        lambda: graf(punkter=[{"navn": "A", "x": "1", "y": "9", "vis_koordinater": False}]),
        "/punkter/0/y",
        "utenfor",
    ),
    (
        "utenfor",
        lambda: graf(punkter=[{"navn": "A", "x": "-3.5", "y": "1", "vis_koordinater": False}]),
        "/punkter/0/x",
        "utenfor",
    ),
    ("utenfor", lambda: graf(funksjoner=[funksjon_("x + 20")]), U, "synlig"),
    (
        "navn",
        lambda: graf(funksjoner=[funksjon_("x"), funksjon_("2*x")]),
        "/funksjoner/1/navn",
        "ulike navn",
    ),
    (
        "navn",
        lambda: graf(
            punkter=[
                {"navn": "A", "x": "1", "y": "3", "vis_koordinater": True},
                {"navn": "B", "x": "1", "y": "2", "vis_koordinater": True},
                {"navn": "A", "x": "2", "y": "3", "vis_koordinater": False},
            ]
        ),
        "/punkter/2/navn",
        "ulike navn",
    ),
    (
        "for_mange",
        lambda: Graf.model_construct(
            **{
                **graf().model_dump(),
                "funksjoner": [
                    Graffunksjon(navn=n, uttrykk="x", fra="-1", til="1", merke=None)
                    for n in "fghpq"
                ],
            }
        ),
        "/funksjoner",
        "Høyst 4",
    ),
    (
        "for_mange",
        lambda: Graf.model_construct(
            **{
                **graf().model_dump(),
                "funksjoner": [],
                "punkter": [
                    Grafpunkt(navn=n, x="1", y="1", vis_koordinater=False) for n in "ABCDEFGHI"
                ],
            }
        ),
        "/punkter",
        "Høyst 8",
    ),
    # Uten 0 i vinduet står den andre aksen ved kanten, og kanten må være på en strek.
    ("vindu", lambda: graf(x_min="0.5", funksjoner=[], punkter=[]), "/x_min", "multiplum"),
    (
        "vindu",
        lambda: graf(x_min="-10", x_maks="-2.5", funksjoner=[], punkter=[]),
        "/x_maks",
        "multiplum",
    ),
]


@pytest.mark.parametrize(
    ("kode", "lag", "sti", "i_meldingen"), FEIL, ids=[f"{f[0]}-{i}" for i, f in enumerate(FEIL)]
)
def test_hver_feilkode_med_sti_og_melding_paa_norsk(
    kode: str, lag: Callable[[], Graf], sti: str, i_meldingen: str
) -> None:
    feil = feil_fra(lag())
    assert (feil.kode, feil.sti) == (kode, sti), feil.melding
    assert i_meldingen == "*" or i_meldingen in feil.melding, feil.melding
    assert feil.melding.strip() and str(feil) == feil.melding
    # Norsk: ingen sporing og ingen engelsk feiltekst fra Python eller SymPy.
    for engelsk in ("Traceback", "Error", "error", "invalid", "expected", "None"):
        assert engelsk not in feil.melding, feil.melding


def test_alle_feilkodene_er_proevd() -> None:
    from typing import get_args

    from motorer.figurmotor.grensesnitt import Figurfeilkode

    # `form` og `maal` gjelder bare plane figurer (`test_figurmotor_planfigur.py`).
    assert {kode for kode, *_ in FEIL} == set(get_args(Figurfeilkode)) - {"form", "maal", "svar"}


def test_rot_fra_minus_en_og_en_over_x_over_null_er_udefinert() -> None:
    for uttrykk, fra, til in (("x^0.5", "-1", "3"), ("1/x", "-1", "1"), ("1/x", "0", "3")):
        g = graf(funksjoner=[funksjon_(uttrykk, fra=fra, til=til)], punkter=[])
        feil = feil_fra(g)
        assert (feil.kode, feil.sti) == ("udefinert", U), uttrykk
    # Uten null i intervallet går det.
    for uttrykk, fra, til in (("x^0.5", "0", "3"), ("1/x", "0.5", "3")):
        tegning.tegn_graf(graf(funksjoner=[funksjon_(uttrykk, fra=fra, til=til)], punkter=[]))


def test_udefinert_ogsaa_naar_sympy_ville_forkortet_det_bort() -> None:
    for uttrykk in ("x/x", "x^2/x", "1/(x - 0.3)", "sqrt(1 - sqrt(x + 2))"):
        feil = feil_fra(graf(funksjoner=[funksjon_(uttrykk, fra="-1", til="1")], punkter=[]))
        assert feil.kode == "udefinert", uttrykk


def test_det_som_ikke_kan_avgjores_er_ikke_udefinert() -> None:
    feil = funksjon.IkkeDefinert("x")
    assert funksjon.er_udefinert(feil)
    ikke_avgjort = Regnefeil("ikke_tall", "Regnemotoren kan ikke avgjøre denne verdien.")
    assert not funksjon.er_udefinert(ikke_avgjort)


@pytest.mark.parametrize(
    ("uttrykk", "i_meldingen"),
    [
        ("x__y", "understrek"),
        ("__import__(x)", "understrek"),
        ("a*x", "«a»"),
        ("2^1000 + a", "«a»"),
        ("x + y", "«y»"),
        ("sqrt(x).real", "punktum"),
    ],
    ids=["understrek", "import", "a", "a-etter-stor-potens", "y", "punktum"],
)
def test_ukjente_navn_og_dobbel_understrek_avvises_for_noe_regnes(
    uttrykk: str, i_meldingen: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    regnet: list[str] = []

    def spion(modul: Any, navn: str) -> None:
        ekte = getattr(modul, navn)

        def kall(tekst: str, *args: Any, **kwargs: Any) -> Any:
            regnet.append(tekst)
            return ekte(tekst, *args, **kwargs)

        monkeypatch.setattr(modul, navn, kall)

    spion(regning, "eksakt")
    spion(regning, "regn")
    spion(funksjon, "kontroller_definert")
    feil = feil_fra(graf(funksjoner=[funksjon_(uttrykk)], punkter=[]))
    assert (feil.kode, feil.sti) == ("uttrykk", U)
    assert i_meldingen in feil.melding, feil.melding
    assert uttrykk not in regnet


# ---------------------------------------------------------------------------
# Det verste tilfellet og flere funksjoner
# ---------------------------------------------------------------------------


def test_fire_funksjoner_og_40_steg_med_desimaler() -> None:
    funksjoner = [
        funksjon_("x", fra="-5", til="5", navn="f", merke=r"\(f\)"),
        funksjon_("-x", fra="-5", til="5", navn="g", merke=r"\(g\)"),
        funksjon_("x + 0.25", fra="-5", til="4.75", navn="h", merke=r"\(h(x) = x + 0{,}25\)"),
        funksjon_("0.5", fra="-5", til="5", navn="k", merke="konstant"),
    ]
    punkter = [
        {"navn": n, "x": str(Fraction(i, 4) - 1), "y": "1.25", "vis_koordinater": i % 2 == 0}
        for i, n in enumerate("ABCDEFGH")
    ]
    g = graf(
        x_min="-5",
        x_maks="5",
        x_steg="0.25",
        y_min="-5",
        y_maks="5",
        y_steg="0.25",
        funksjoner=funksjoner,
        punkter=punkter,
    )
    resultat = tegning.tegn_graf(g)
    assert Tegning.model_validate(resultat.model_dump()) == resultat
    # Fire funksjoner, og de fire punktene uten koordinater (B, D, F, H) på rutenettet.
    assert len(resultat.lesbare_punkter) == 41 + 41 + 40 + 41 + 4
    assert len(resultat.beskrivelse) <= 4000
    assert "annenhver" in resultat.beskrivelse
    for p in resultat.lesbare_punkter:
        x, y = Fraction(Decimal(p.x)), Fraction(Decimal(p.y))
        if p.funksjon.isupper():
            assert y == Fraction(5, 4)
            continue
        forventet = {"f": x, "g": -x, "h": x + Fraction(1, 4), "k": Fraction(1, 2)}[p.funksjon]
        assert y == forventet


def test_for_lang_beskrivelse_er_for_mange() -> None:
    # Fire rette linjer med 41 punkter hver, tall med fire desimaler og lange aksenavn.
    funksjoner = [
        funksjon_(f"x + {d}", fra="-12.5", til="-10", navn=n)
        for n, d in zip("fghk", ("0", "0.0625", "0.125", "0.1875"), strict=True)
    ]
    g = graf(
        x_min="-12.5",
        x_maks="-10",
        x_steg="0.0625",
        y_min="-12.5",
        y_maks="-10",
        y_steg="0.0625",
        x_navn="n" * 80,
        y_navn="n" * 80,
        funksjoner=funksjoner,
        punkter=[],
    )
    with pytest.raises(Figurfeil) as fanget:
        tegning.tegn_graf(g)
    if fanget.value.kode != "for_mange":
        pytest.fail(fanget.value.melding)
    assert fanget.value.sti == "/funksjoner"


def test_eksponentialfunksjon_og_vindu_uten_null() -> None:
    resultat = tegning.tegn_graf(
        graf(
            x_min="1",
            x_maks="6",
            y_min="100",
            y_maks="200",
            y_steg="10",
            x_navn="år",
            y_navn="beløp (kr)",
            funksjoner=[funksjon_("100*1.1^x", fra="1", til="6", merke=None)],
            punkter=[],
        )
    )
    # 100*1.1 = 110 og 100*1.21 = 121: bare 110 er på en strek.
    assert [(p.x, p.y) for p in resultat.lesbare_punkter] == [("1", "110")]
    assert "går fra 100 til 200" in resultat.beskrivelse


# ---------------------------------------------------------------------------
# Broen, protokoll 3
# ---------------------------------------------------------------------------


def kjor(inndata: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-B", "-E", "-s", "-m", "motorer.bro"],
        input=inndata,
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=ROT,
        timeout=120,
        check=False,
    )


def _stemmer(forventet: Any, faktisk: Any) -> bool:
    """«*» er en tekst som ikke er tom."""
    if forventet == "*":
        return isinstance(faktisk, str) and bool(faktisk.strip())
    if isinstance(forventet, dict):
        return (
            isinstance(faktisk, dict)
            and faktisk.keys() == forventet.keys()
            and all(_stemmer(v, faktisk[n]) for n, v in forventet.items())
        )
    if isinstance(forventet, list):
        return (
            isinstance(faktisk, list)
            and len(faktisk) == len(forventet)
            and all(_stemmer(f, a) for f, a in zip(forventet, faktisk, strict=True))
        )
    return type(faktisk) is type(forventet) and faktisk == forventet


def test_eksemplene_for_protokoll_3_gir_svaret_som_star() -> None:
    navn = sorted(
        p.name.removesuffix(".foresporsel.json") for p in EKSEMPLER.glob("*.foresporsel.json")
    )
    assert len(navn) >= 4
    for n in navn:
        prosess = kjor((EKSEMPLER / f"{n}.foresporsel.json").read_text(encoding="utf-8"))
        forventet = json.loads((EKSEMPLER / f"{n}.svar.json").read_text(encoding="utf-8"))
        assert prosess.returncode == (2 if "avvist" in forventet else 0), prosess.stderr[-500:]
        assert _stemmer(forventet, json.loads(prosess.stdout)), n


def test_protokoll_3_som_ikke_er_et_heltall_er_ikke_protokoll_3() -> None:
    for protokoll in ("true", "3.0", '"3"'):
        prosess = kjor('{"protokoll": ' + protokoll + ', "operasjon": {"type": "tegn_graf"}}')
        assert prosess.returncode == 2
        assert json.loads(prosess.stdout)["protokoll"] == 1


def test_for_mange_funksjoner_over_broen_er_avvist() -> None:
    # Skjemaet tillater høyst fire, så broen avviser før figurmotoren ser grafen.
    data = graf().model_dump()
    data["funksjoner"] = [{**funksjon_("x"), "navn": n} for n in "fghpq"]
    prosess = kjor(json.dumps({"protokoll": 3, "operasjon": {"type": "tegn_graf", "graf": data}}))
    assert prosess.returncode == 2
    assert json.loads(prosess.stdout)["protokoll"] == 1


def test_tallet_der_aksene_krysser_staar_alltid() -> None:
    # Tynnet: tallene står ved annenhver strek, regnet fra 125, ikke fra 0.
    tynnet = graf(
        x_min="0",
        x_maks="20",
        x_steg="0.5",
        y_min="125",
        y_maks="725",
        y_steg="25",
        funksjoner=[funksjon_("25*x + 150", fra="0", til="20")],
        punkter=[],
    )
    resultat = tegning.tegn_graf(tynnet)
    tekster = kommentarer(resultat.svg)
    assert "125" in tekster and "175" in tekster and "150" not in tekster
    assert "annenhver" in resultat.beskrivelse
    # Y-aksen går gjennom tallet 6 på x-aksen, så det står ved siden av.
    ved_siden = graf(
        x_min="6",
        x_maks="18",
        y_min="-5",
        y_maks="10",
        funksjoner=[funksjon_("x - 10", fra="6", til="18")],
        punkter=[],
    )
    assert "6" in kommentarer(tegning.tegn_graf(ved_siden).svg)
    # I origo står én 0.
    assert kommentarer(tegning.tegn_graf(graf()).svg).count("0") == 1


def test_det_som_ikke_kan_avgjores_gir_uttrykk_gjennom_motoren() -> None:
    feil = feil_fra(graf(funksjoner=[funksjon_("1/(2^x - x - 2)")], punkter=[]))
    assert (feil.kode, feil.sti) == ("uttrykk", U)
    assert "kan ikke avgjøre" in feil.melding


def test_desimalkomma_i_en_formel_settes_uten_mellomrom() -> None:
    g = graf(funksjoner=[funksjon_("0.5*x", navn="g", merke=r"\(g(x) = 0,5x\)")], punkter=[])
    resultat = tegning.tegn_graf(g)
    assert "$g(x) = 0{,}5x$" in kommentarer(resultat.svg)
    assert resultat.elevtekst[2].tekst == r"\(g(x) = 0,5x\)"


@pytest.mark.parametrize(
    ("uttrykk", "form"),
    [
        ("2*x + 1", "en rett linje"),
        ("3", "en vannrett rett linje"),
        ("0.5*x^2 - x", "en parabel"),
        ("2^x", "en kurve"),
        ("x^3", "en kurve"),
        # Moteksempelet fra review: null i alle prøvepunktene, men en topp ved x = 0,2.
        ("abs(x - 0.1) - 2*abs(x - 0.2) + abs(x - 0.3)", "en kurve"),
        ("x + abs(x - 0.1) - 2*abs(x - 0.2) + abs(x - 0.3)", "en kurve"),
    ],
)
def test_beskrivelsen_sier_hvordan_grafen_gaar_mellom_punktene(uttrykk: str, form: str) -> None:
    resultat = tegning.tegn_graf(
        graf(funksjoner=[funksjon_(uttrykk, fra="0", til="3", merke=None)], punkter=[])
    )
    assert f"Den er {form}." in resultat.beskrivelse


def test_en_rett_linje_uten_to_rutenettkryss_avvises() -> None:
    # R3 (sluttreview 2, funn 2): x + 0,5 og −2x + 0,5 i vinduet x = −2 … 2, y = −5 … 5 fikk samme
    # beskrivelse, fordi ingen av dem går gjennom et rutenettkryss.
    # Codex: også med irrasjonale koeffisienter, og når merket ikke viser funksjonen riktig.
    for uttrykk, merke in (
        ("x + 0.5", r"\(f\)"),
        ("-2*x + 0.5", r"\(f\)"),
        ("0.5", r"\(f\)"),
        ("sqrt(2)*x + 0.5", r"\(f\)"),
        ("-sqrt(2)*x + 0.5", r"\(f\)"),
    ):
        g = graf(
            x_min="-2",
            x_maks="2",
            y_min="-5",
            y_maks="5",
            funksjoner=[funksjon_(uttrykk, fra="-2", til="2", merke=merke)],
            punkter=[],
        )
        with pytest.raises(Figurfeil) as fanget:
            tegning.tegn_graf(g, sjekk_kryss=True)
        feil = fanget.value
        assert (feil.kode, feil.sti) == ("vindu", "/funksjoner/0"), uttrykk
        # ADR-210: uten sjekk_kryss (tegning etter kontrollen, løsningsgrafen) tegnes den.
        tegning.tegn_graf(g)
        assert "minst to" in feil.melding


def test_en_rett_linje_med_to_rutenettkryss_og_en_kurve_med_ett_godtas() -> None:
    # Moteksempel (ADR-083): linjen 2x + 1 går gjennom mange kryss, og en kurve som bare kan
    # leses av omtrent, er fortsatt lov.
    tegning.tegn_graf(
        sjekk_kryss=True,
        graf=graf(funksjoner=[funksjon_("2*x + 1", fra="-2", til="3")], punkter=[]),
    )
    # Codex: viser merket funksjonen, står den i beskrivelsen, og linjen er entydig.
    tegning.tegn_graf(
        sjekk_kryss=True,
        graf=graf(
            x_min="-2",
            x_maks="2",
            y_min="-5",
            y_maks="5",
            funksjoner=[funksjon_("x + 0.5", fra="-2", til="2", merke=r"\(f(x) = x + 0{,}5\)")],
            punkter=[],
        ),
    )
    tegning.tegn_graf(
        sjekk_kryss=True,
        graf=graf(
            x_min="1",
            x_maks="6",
            y_min="100",
            y_maks="200",
            y_steg="10",
            funksjoner=[funksjon_("100*1.1^x", fra="1", til="6", merke=None)],
            punkter=[],
        ),
    )


def svar_(uttrykk: tuple[str, ...] = (), tekster: tuple[str, ...] = ()) -> Losningssvar:
    return Losningssvar(uttrykk=list(uttrykk), tekster=list(tekster))


def test_grafen_i_losningsforslaget_maa_vaere_grafen_til_svaret() -> None:
    g = graf(funksjoner=[funksjon_("2*x + 1", fra="0", til="3", merke=None)], punkter=[])
    # Samme funksjon skrevet på en annen måte er svaret.
    tegning.tegn_graf(g, svar=svar_(("1 + 2*x",)))
    tegning.tegn_graf(g, svar=svar_(("(4*x + 2)/2",)))
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(g, svar=svar_(("2*x + 2",)))
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner/0")
    assert "grafen til svaret" in feil.value.melding


def test_hver_funksjon_i_grafen_i_losningsforslaget_er_et_svar() -> None:
    # Codex F2: én riktig funksjon skjuler ikke en feil.
    g = graf(
        funksjoner=[
            funksjon_("x", fra="0", til="3", merke=None),
            {**funksjon_("3*x", fra="0", til="2", merke=None), "navn": "g"},
        ],
        punkter=[],
    )
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(g, svar=svar_(("x", "2*x")))
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner/1")
    tegning.tegn_graf(g, svar=svar_(("x", "3*x")))


def test_hvert_svar_i_x_er_tegnet_og_grafen_er_ikke_tom() -> None:
    # Sluttreview runde 2, T9 (ADR-211): et tomt koordinatsystem godtas ikke, og et svar i x som
    # ikke er tegnet, er et funn.
    tom = graf(funksjoner=[], punkter=[])
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(tom, svar=svar_(("2*x + 1",)))
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner")
    en = graf(funksjoner=[funksjon_("2*x + 1", fra="0", til="3", merke=None)], punkter=[])
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(en, svar=svar_(("2*x + 1", "x^2")))
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner")
    assert "x^2" in feil.value.melding


def punkt(x: str, y: str, navn: str = "A") -> dict[str, Any]:
    return {"navn": navn, "x": x, "y": y, "vis_koordinater": True}


def test_et_punkt_i_losningsgrafen_er_koordinatparet_med_samme_navn() -> None:
    # Sluttreview runde 2, T7 (ADR-211): A og B byttet, og A = (3, 7) på grafen for svaret
    # (1, 3), ble godtatt.
    from motorer.figurmotor.grensesnitt import NavngittPunkt

    par = [NavngittPunkt(navn="A", x="1", y="3"), NavngittPunkt(navn="B", x="2", y="5")]
    bare_punkter = Losningssvar(uttrykk=[], punkter=par)
    for punkter in ([punkt("2", "5"), punkt("1", "3", "B")], [punkt("1", "3")]):
        with pytest.raises(Figurfeil) as feil:
            tegning.tegn_graf(graf(funksjoner=[], punkter=punkter), svar=bare_punkter)
        assert feil.value.kode == "svar"
    tegning.tegn_graf(
        graf(funksjoner=[], punkter=[punkt("1", "3"), punkt("2", "5", "B")]), svar=bare_punkter
    )
    f = funksjon_("2*x + 1", fra="0", til="3", merke=None)
    med_funksjon = Losningssvar(uttrykk=["2*x + 1"], punkter=[par[0]])
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(graf(funksjoner=[f], punkter=[punkt("3", "7")]), svar=med_funksjon)
    assert (feil.value.kode, feil.value.sti) == ("svar", "/punkter/0")
    tegning.tegn_graf(graf(funksjoner=[f], punkter=[punkt("1", "3")]), svar=med_funksjon)
    # Uten et navngitt par er et punkt et funn; eksakt sammenligning.
    with pytest.raises(Figurfeil):
        tegning.tegn_graf(graf(funksjoner=[f], punkter=[punkt("1", "3")]), svar=svar_(("2*x + 1",)))
    tegning.tegn_graf(
        graf(funksjoner=[], punkter=[punkt("-0.5", "2")]),
        svar=Losningssvar(uttrykk=[], punkter=[NavngittPunkt(navn="A", x="-(1/2)", y="4/2")]),
    )
    # Moteksempel: i oppgaven er punkter som før.
    tegning.tegn_graf(graf(funksjoner=[f], punkter=[punkt("1", "3")]))


def test_grafen_i_losningsforslaget_kan_vaere_funksjonen_teksten_gir() -> None:
    # ADR-170, fra den ekte kjøringen lk-b-figursteg (d1-002-n1): «Tegn grafen til \(f(x) = 2x +
    # 1\)» har ikke funksjonen som svar, fordi porten avviser et svar som bare gjentar formelen.
    g = graf(funksjoner=[funksjon_("2*x + 1", fra="0", til="3", merke=None)], punkter=[])
    tekst = r"Funksjonen er gitt ved \(f(x) = 2x + 1\). Tegn grafen til \(f\)."
    tegning.tegn_graf(g, svar=Losningssvar(uttrykk=[], tekster=[tekst]))
    tegning.tegn_graf(g, svar=Losningssvar(uttrykk=[], tekster=[r"\(y = 1 + 2x\)"]))
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(g, svar=Losningssvar(uttrykk=[], tekster=[r"\(f(x) = 2x + 2\)"]))
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner/0")
    # En formel med en annen bokstav enn x, eller uten «f(x) =», er ingen gitt funksjon.
    assert tegning.gitte_funksjoner([r"\(g(x) = ax + 1\)", r"\(2x + 1\)", r"\(x = 3\)"]) == []
    # Codex: \(a(x) = 2x + 1\) kan være likningen a · x = 2x + 1 med parameteren a. Bare f, g og
    # h er funksjonsnavn, som i formelleseren.
    andre = [r"\(a(x) = 2x + 1\)", r"\(x(x) = 2x + 1\)", r"\(p(x) = 2x + 1\)", r"\(K(x) = 5x\)"]
    assert tegning.gitte_funksjoner(andre) == []
    assert tegning.gitte_funksjoner([r"\(g(x) = 50x + 200\)"]) == [("g", "50*x+200")]


def test_en_gitt_funksjon_gjelder_grafen_med_samme_navn() -> None:
    # Codex (ADR-173): teksten gir f og g; grafene kan ikke byttes.
    tekst = r"Funksjonene er \(f(x) = 2x + 1\) og \(g(x) = -x + 3\). Tegn grafene."
    svar = Losningssvar(uttrykk=[], tekster=[tekst])
    riktig = [
        funksjon_("2*x + 1", fra="0", til="2", merke=None),
        {**funksjon_("-x + 3", fra="0", til="2", merke=None), "navn": "g"},
    ]
    tegning.tegn_graf(graf(funksjoner=riktig, punkter=[]), svar=svar)
    byttet = [
        funksjon_("-x + 3", fra="0", til="2", merke=None),
        {**funksjon_("2*x + 1", fra="0", til="2", merke=None), "navn": "g"},
    ]
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(graf(funksjoner=byttet, punkter=[]), svar=svar)
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner/0")


def test_et_merke_med_funksjonsuttrykk_er_lik_grafen() -> None:
    # Codex (ADR-173): merket \(f(x) = 5x + 2\) ved grafen 2x + 1 avvises, i alle grafer.
    for merke in (r"\(f(x) = 5x + 2\)", r"\(f(x) = x + 1\)"):
        feil = feil_fra(graf(funksjoner=[funksjon_("2*x + 1", merke=merke)], punkter=[]))
        assert (feil.kode, feil.sti) == ("uttrykk", "/funksjoner/0/merke"), merke
    # Moteksempel: likt uttrykk skrevet annerledes, og et merke uten uttrykk, godtas.
    godtatt: tuple[str | None, ...] = (r"\(f(x) = 1 + 2x\)", r"\(f\)", r"\(y = 2x + 1\)", None)
    for vist in godtatt:
        tegning.tegn_graf(graf(funksjoner=[funksjon_("2*x + 1", merke=vist)], punkter=[]))


def test_navnet_i_merket_er_den_gitte_funksjonen_og_merket_er_helt_kontrollert() -> None:
    # Codex runde 2 (ADR-173): synlige navn byttet, flere formler og likhetskjeder i merket.
    tekst = r"Funksjonene er \(f(x) = 2x + 1\) og \(g(x) = -x + 3\). Tegn grafene."
    svar = Losningssvar(uttrykk=[], tekster=[tekst])
    byttet = [
        funksjon_("2*x + 1", fra="0", til="2", merke=r"\(g\)"),
        {**funksjon_("-x + 3", fra="0", til="2", merke=r"\(f\)"), "navn": "g"},
    ]
    with pytest.raises(Figurfeil) as feil:
        tegning.tegn_graf(graf(funksjoner=byttet, punkter=[]), svar=svar)
    assert (feil.value.kode, feil.value.sti) == ("svar", "/funksjoner/0/merke")
    for merke in (r"\(f(x)=2x+1\), \(f(x)=5x+2\)", r"\(f(x)=2x+1=5x+2\)"):
        feil2 = feil_fra(graf(funksjoner=[funksjon_("2*x + 1", merke=merke)], punkter=[]))
        assert (feil2.kode, feil2.sti) == ("uttrykk", "/funksjoner/0/merke"), merke


def test_en_stykkevis_funksjon_med_ett_merke_godtas_i_oppgaven() -> None:
    # Moteksempel fra sluttserie 2 (app-8cc7f51f6af3, d1-021-n2): f tegnet i tre biter, merket
    # \(f\) ved midtbiten, som har det interne navnet g.
    biter = [
        funksjon_("x", fra="-2", til="2", merke=None),
        {**funksjon_("2*x - 2", fra="2", til="3", merke=r"\(f\)"), "navn": "g"},
        {**funksjon_("7 - x", fra="3", til="4", merke=None), "navn": "h"},
    ]
    tegning.tegn_graf(graf(funksjoner=biter, punkter=[]))


def test_regelen_om_to_rutenettkryss_gjelder_ikke_grafen_i_losningsforslaget() -> None:
    # ADR-210, fra den ekte kjøringen lk-b2-figursteg (d2-007-n2): en kostnad i del 2,
    # f(x) = 4000 + 18,5x, går gjennom ett rutenettkryss. Grafen eleven leser av i oppgaven avvises
    # fortsatt (ADR-172); grafen i løsningsforslaget er kontrollert mot svaret og godtas.
    kostnad = graf(
        x_min="0",
        x_maks="100",
        x_steg="10",
        y_min="4000",
        y_maks="6000",
        y_steg="250",
        x_navn="antall",
        y_navn="kostnad (kr)",
        funksjoner=[funksjon_("4000 + 18.5*x", fra="0", til="100", merke=r"\(f\)")],
        punkter=[],
    )
    with pytest.raises(Figurfeil) as fanget:
        tegning.tegn_graf(kostnad, sjekk_kryss=True)
    assert (fanget.value.kode, fanget.value.sti) == ("vindu", "/funksjoner/0")
    # Tegning etter kontrollen og i måleapparatet sjekker ikke regelen (codex, ADR-210).
    tegning.tegn_graf(kostnad, med_png=True)
    svar = Losningssvar(uttrykk=["18.5*x + 4000"], tekster=[])
    tegning.tegn_graf(kostnad, svar=svar)
    # Løsningsgrafen må fortsatt være grafen til svaret.
    with pytest.raises(Figurfeil) as feil2:
        tegning.tegn_graf(kostnad, svar=Losningssvar(uttrykk=["4000 + 18*x"]))
    assert feil2.value.kode == "svar"


def test_merket_er_et_navn_eller_funksjonen_og_ikke_annet() -> None:
    # Sluttreview runde 2, T8 (ADR-214): hele merket følger en hviteliste.
    for merke in (
        r"\(2x+9\)",
        "f(x) = 2x + 9",
        r"\(f\) og \(g\)",
        r"Grafen til \(f\)",
        "Linje ni",
        # Codex runde 1: Unicode-matematikk er ikke tekst.
        "x²",
        "πx",
    ):
        feil = feil_fra(graf(funksjoner=[funksjon_("2*x + 1", merke=merke)], punkter=[]))
        assert (feil.kode, feil.sti) == ("uttrykk", "/funksjoner/0/merke"), merke
    # I oppgaven er en tekst uten tall lov (tallkontrollen leser den); i løsningsforslaget ikke.
    tekst = graf(funksjoner=[funksjon_("2*x + 1", fra="0", til="3", merke="Klasse A")], punkter=[])
    tegning.tegn_graf(tekst)
    with pytest.raises(Figurfeil) as feil2:
        tegning.tegn_graf(tekst, svar=svar_(("2*x + 1",)))
    assert (feil2.value.kode, feil2.value.sti) == ("uttrykk", "/funksjoner/0/merke")
    # Moteksempel: merkene i leveringene godtas.
    for vist in (r"\(f\)", r"\(g(x)\)", r"\(f(x) = 1 + 2x\)", "Oskar", "en linje", None):
        tegning.tegn_graf(graf(funksjoner=[funksjon_("2*x + 1", merke=vist)], punkter=[]))


def test_to_kurver_med_samme_rutenettkryss_beskrives_ulikt() -> None:
    # Sluttreview runde 2, T5 (ADR-213): x² og −x² i x-vinduet 0–1 (steg 1) og y-vinduet −2–2
    # (steg 2) går bare gjennom krysset (0, 0) og fikk samme beskrivelse; en avlesning av f(1)
    # kunne da ikke kontrolleres av kontrolleseren.
    def med(uttrykk: str) -> str:
        return tegning.tegn_graf(
            graf(
                x_min="0",
                x_maks="1",
                x_steg="1",
                y_min="-2",
                y_maks="2",
                y_steg="2",
                funksjoner=[funksjon_(uttrykk, fra="0", til="1", merke=r"\(f\)")],
                punkter=[],
            )
        ).beskrivelse

    pluss, minus = med("x^2"), med("-x^2")
    assert pluss != minus
    assert "verdiene: (1; 1)" in pluss
    assert "verdiene: (1; −1)" in minus
    # En rett linje er bestemt av sine to rutenettkryss og får ingen verdiliste.
    assert "Ved de andre strekene" not in tegning.tegn_graf(graf()).beskrivelse

    # Codex: presisjon etter y-steget, så verdier som er ulike på streken, ikke avrundes likt.
    def lite(uttrykk: str) -> str:
        return tegning.tegn_graf(
            graf(
                x_min="0",
                x_maks="1",
                x_steg="1",
                y_min="0",
                y_maks="0.004",
                y_steg="0.001",
                funksjoner=[funksjon_(uttrykk, fra="0", til="1", merke=None)],
                punkter=[],
            )
        ).beskrivelse

    assert lite("x^2/300") != lite("x^2/600")
    # Codex: lange endelige desimaler blåser ikke opp beskrivelsen til for_mange.
    lang = tegning.tegn_graf(
        graf(
            x_min="0",
            x_maks="40",
            x_steg="1",
            y_min="0",
            y_maks="3",
            y_steg="0.5",
            funksjoner=[
                funksjon_("1.01^x", fra="0", til="40", merke=None),
                {**funksjon_("1.02^x", fra="0", til="40", merke=None), "navn": "g"},
            ],
            punkter=[],
        )
    )
    assert len(lang.beskrivelse) <= tegning.MAKS_BESKRIVELSE
