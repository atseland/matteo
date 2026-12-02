"""Tester for plane figurer med mål i figurmotoren (spor B, G2, ADR-125).

Figurene i ``LAERERENS`` er fem av figurtypene i lærerens prøver
(``analyse/referanseprover-2026-11-18/rapporter/09_figurkatalog.csv``),
skrevet i skjemaet for hånd. Feilene i ``PLANTEDE`` er plantet i figurdataene
og skal fanges med riktig kode og sti.
"""

import base64
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from motorer.figurmotor import planfigur
from motorer.figurmotor.grensesnitt import Figurfeil, Planfigur, Planfigurmotor, Tegning

ROT = Path(__file__).resolve().parents[2]

# mypy sjekker at modulen oppfyller protokollen.
_MOTOR: Planfigurmotor = planfigur


def P(navn: str, x: str, y: str, vis: bool = True) -> dict[str, Any]:  # noqa: N802
    return {"navn": navn, "x": x, "y": y, "vis_navn": vis}


def L(fra: str, til: str, merke: str | None = None, strek: str = "hel") -> dict[str, Any]:  # noqa: N802
    return {"fra": fra, "til": til, "strek": strek, "merke": merke}


def V(t: str, a: str, b: str, rett: bool = False, merke: str | None = None) -> dict[str, Any]:  # noqa: N802
    return {"toppunkt": t, "fra": a, "til": b, "rett": rett, "merke": merke}


def figur(**deler: Any) -> dict[str, Any]:
    return {"mangekanter": [], "linjestykker": [], "vinkler": [], "sirkler": [], **deler}


LAERERENS: dict[str, dict[str, Any]] = {
    # 10. trinn 2024: rettvinklet trekant med høyden ned på hypotenusen, 60, 36, 48, x og y.
    "hoyde_paa_hypotenusen": figur(
        punkter=[P("A", "0", "0"), P("B", "60", "0"), P("C", "21.6", "28.8"), P("D", "21.6", "0")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        linjestykker=[
            L("A", "C", "36 cm"),
            L("B", "C", "48 cm"),
            L("A", "B", "60 cm"),
            L("A", "D", r"\(x\)"),
            L("D", "B", r"\(y\)"),
            L("C", "D", None, "stiplet"),
        ],
        vinkler=[V("C", "A", "B", True), V("D", "C", "B", True)],
    ),
    # 8. trinn 2025: rettvinklet trekant med 60° og bue på begge spisse vinkler.
    "seksti_grader": figur(
        punkter=[P("A", "0", "0"), P("B", "2", "0"), P("C", "0", "2*sqrt(3)")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": True}],
        linjestykker=[L("A", "B", "2 cm")],
        vinkler=[V("A", "B", "C", True), V("B", "C", "A", False, "60°"), V("C", "A", "B")],
    ),
    # 8. trinn 2025: trapes med sidene a og b og stiplet høyde h med rettvinkelmerke.
    "trapes": figur(
        punkter=[
            P("A", "0", "0", False),
            P("B", "6", "0", False),
            P("C", "4", "3", False),
            P("D", "1", "3", False),
            P("E", "1", "0", False),
        ],
        mangekanter=[{"hjorner": ["A", "B", "C", "D"], "fylt": False}],
        linjestykker=[
            L("A", "B", r"\(a\)"),
            L("D", "C", r"\(b\)"),
            L("D", "E", r"\(h\)", "stiplet"),
        ],
        vinkler=[V("E", "D", "B", True)],
    ),
    # 8. trinn 2024: to formlike trekanter.
    "formlike": figur(
        punkter=[
            P("A", "0", "0"),
            P("B", "4", "0"),
            P("C", "0", "3"),
            P("D", "6", "0"),
            P("E", "14", "0"),
            P("F", "6", "6"),
        ],
        mangekanter=[
            {"hjorner": ["A", "B", "C"], "fylt": True},
            {"hjorner": ["D", "E", "F"], "fylt": True},
        ],
        linjestykker=[
            L("A", "B", "4 cm"),
            L("A", "C", "3 cm"),
            L("D", "E", "8 cm"),
            L("E", "F", r"\(x\)"),
        ],
        vinkler=[V("A", "B", "C", True), V("D", "E", "F", True)],
    ),
    # 8. trinn 2022: kvadrat innskrevet i sirkel.
    "kvadrat_i_sirkel": figur(
        punkter=[
            P("A", "2", "2"),
            P("B", "-2", "2"),
            P("C", "-2", "-2"),
            P("D", "2", "-2"),
            P("M", "0", "0"),
        ],
        mangekanter=[{"hjorner": ["A", "B", "C", "D"], "fylt": True}],
        linjestykker=[L("A", "B", "4 cm"), L("M", "A", r"\(r\)", "stiplet")],
        sirkler=[{"sentrum": "M", "gjennom": "A", "strek": "hel"}],
    ),
}


def tegn(data: dict[str, Any], med_png: bool = False) -> Tegning:
    return planfigur.tegn_planfigur(Planfigur.model_validate(data), med_png=med_png)


@pytest.mark.parametrize("navn", sorted(LAERERENS))
def test_laererens_figurtyper_kan_tegnes(navn: str) -> None:
    resultat = tegn(LAERERENS[navn], med_png=True)
    assert resultat.svg.startswith("<?xml") or "<svg" in resultat.svg
    assert "<script" not in resultat.svg
    assert resultat.png is not None
    assert base64.b64decode(resultat.png)[:8] == b"\x89PNG\r\n\x1a\n"
    assert resultat.lesbare_punkter == []


def test_png_bare_naar_den_er_bedt_om() -> None:
    assert tegn(LAERERENS["trapes"]).png is None


def test_samme_figur_gir_samme_svar() -> None:
    assert tegn(LAERERENS["formlike"], True) == tegn(LAERERENS["formlike"], True)


def test_beskrivelsen_sier_hvilket_merke_som_staar_hvor_og_ingen_koordinater() -> None:
    b = tegn(LAERERENS["hoyde_paa_hypotenusen"]).beskrivelse
    assert "Trekant ABC er tegnet." in b
    assert "Linjestykket AC er tegnet med hel strek og er merket «36 cm»." in b
    assert "Linjestykket AD er tegnet med hel strek og er merket «\\(x\\)»." in b
    assert "Linjestykket CD er tegnet med stiplet strek og er uten merke." in b
    assert "Vinkelen ved D, mellom DC og DB, er merket som rett vinkel" in b
    assert "Punktet D ligger på siden AB." in b
    for tall in ("21,6", "21.6", "28,8", "28.8"):
        assert tall not in b


def test_beskrivelsen_sier_hvilke_navn_som_staar_i_figuren() -> None:
    assert "Ingen punktnavn står i figuren." in tegn(LAERERENS["trapes"]).beskrivelse
    data = json.loads(json.dumps(LAERERENS["seksti_grader"]))
    data["punkter"][2]["vis_navn"] = False
    assert "Bare disse punktnavnene står i figuren: A, B." in tegn(data).beskrivelse


def test_beskrivelsen_har_sirkelen_og_punktene_paa_den() -> None:
    b = tegn(LAERERENS["kvadrat_i_sirkel"]).beskrivelse
    assert "En sirkel med sentrum M går gjennom A" in b
    assert "Punktet C ligger på sirkelen med sentrum M." in b
    assert (
        "Vinkelen ved C, mellom CA og CB, er merket med en bue uten tekst."
        in tegn(LAERERENS["seksti_grader"]).beskrivelse
    )


def test_elevteksten_er_merkene_med_stien() -> None:
    tekster = [(e.sti, e.tekst) for e in tegn(LAERERENS["seksti_grader"]).elevtekst]
    assert tekster == [("/linjestykker/0/merke", "2 cm"), ("/vinkler/1/merke", "60°")]


def test_avrundede_maal_og_maal_i_latex() -> None:
    # Hypotenusen er sqrt(50) = 7,07...
    trekant = figur(
        punkter=[P("A", "0", "0"), P("B", "5", "0"), P("C", "0", "5")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        linjestykker=[L("B", "C", "7,1 cm"), L("A", "B", r"\(5\text{ cm}\)")],
        vinkler=[V("B", "A", "C", False, r"\(45^\circ\)")],
    )
    tegn(trekant)
    trekant["linjestykker"][0]["merke"] = "7,0 cm"
    with pytest.raises(Figurfeil) as feil:
        tegn(trekant)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")
    trekant["linjestykker"][0]["merke"] = "7,1 cm"
    trekant["linjestykker"][1]["merke"] = r"\(6\text{ cm}\)"
    with pytest.raises(Figurfeil) as feil:
        tegn(trekant)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/1/merke")


def _endret(navn: str, sti: str, verdi: Any) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(json.dumps(LAERERENS[navn]))
    *veien, siste = sti.strip("/").split("/")
    sted: Any = data
    for del_ in veien:
        sted = sted[int(del_)] if isinstance(sted, list) else sted[del_]
    if isinstance(sted, list):
        sted[int(siste)] = verdi
    else:
        sted[siste] = verdi
    return data


#: (figur, stien som endres, ny verdi, koden, stien i feilen)
PLANTEDE: list[tuple[str, str, Any, str, str]] = [
    # Et mål som ikke stemmer med figuren.
    ("hoyde_paa_hypotenusen", "/linjestykker/0/merke", "37 cm", "maal", "/linjestykker/0/merke"),
    ("hoyde_paa_hypotenusen", "/punkter/2/y", "30", "maal", "/linjestykker/0/merke"),
    ("seksti_grader", "/vinkler/1/merke", "45°", "maal", "/vinkler/1/merke"),
    ("seksti_grader", "/punkter/2/y", "3", "maal", "/vinkler/1/merke"),
    ("formlike", "/linjestykker/2/merke", "8 m", "maal", "/linjestykker/2/merke"),
    # En rett vinkel som ikke er rett.
    ("trapes", "/punkter/4/x", "1.5", "maal", "/vinkler/0/rett"),
    ("formlike", "/punkter/5/x", "7", "maal", "/vinkler/1/rett"),
    # Navn.
    ("formlike", "/punkter/1/navn", "A", "navn", "/punkter/1/navn"),
    ("trapes", "/linjestykker/0/til", "Q", "navn", "/linjestykker/0/til"),
    ("kvadrat_i_sirkel", "/sirkler/0/gjennom", "Z", "navn", "/sirkler/0/gjennom"),
    # Formen.
    ("trapes", "/punkter/4/x", "0", "form", "/punkter/4"),
    ("trapes", "/mangekanter/0/hjorner", ["A", "C", "B", "D"], "form", "/mangekanter/0"),
    ("seksti_grader", "/punkter/2", P("C", "4", "0"), "form", "/mangekanter/0"),
    ("formlike", "/mangekanter/0/hjorner", ["A", "B", "A"], "form", "/mangekanter/0/hjorner/2"),
    ("trapes", "/linjestykker/1/til", "D", "form", "/linjestykker/1"),
    ("seksti_grader", "/vinkler/2/fra", "C", "form", "/vinkler/2"),
    ("kvadrat_i_sirkel", "/sirkler/0/gjennom", "M", "form", "/sirkler/0"),
    # Uttrykk og merker.
    ("trapes", "/punkter/1/x", "a + 6", "uttrykk", "/punkter/1/x"),
    ("trapes", "/punkter/1/x", "sqrt(-1)", "uttrykk", "/punkter/1/x"),
    ("trapes", "/linjestykker/0/merke", r"\(\frac{1}{\)", "uttrykk", "/linjestykker/0/merke"),
]


@pytest.mark.parametrize(
    ("navn", "sti", "verdi", "kode", "feilsti"),
    PLANTEDE,
    ids=[f"{p[3]}-{i}" for i, p in enumerate(PLANTEDE)],
)
def test_plantede_feil_fanges(navn: str, sti: str, verdi: Any, kode: str, feilsti: str) -> None:
    with pytest.raises(Figurfeil) as feil:
        tegn(_endret(navn, sti, verdi))
    assert (feil.value.kode, feil.value.sti) == (kode, feilsti), feil.value.melding
    assert feil.value.melding.strip()


def test_ulike_enheter_avvises() -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "1.2", "0"), P("C", "0", "0.3")],
        linjestykker=[L("A", "B", "1,2 m"), L("A", "C", "30 cm")],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert feil.value.kode == "maal"
    assert "ulike enheter" in feil.value.melding


def test_vinkel_paa_180_grader_avvises() -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "1", "0"), P("C", "2", "0")],
        vinkler=[V("B", "A", "C")],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("form", "/vinkler/0")


def test_alle_feilkodene_for_plane_figurer_er_proevd() -> None:
    assert {p[3] for p in PLANTEDE} == {"maal", "navn", "form", "uttrykk"}


# ---------------------------------------------------------------------------
# Broen, protokoll 3
# ---------------------------------------------------------------------------


def test_plan_figur_over_broen() -> None:
    foresporsel = {
        "protokoll": 3,
        "operasjon": {
            "type": "tegn_planfigur",
            "planfigur": LAERERENS["seksti_grader"],
            "med_png": True,
        },
    }
    prosess = subprocess.run(
        [sys.executable, "-B", "-E", "-s", "-m", "motorer.bro"],
        input=json.dumps(foresporsel),
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=ROT,
        timeout=120,
        check=False,
    )
    assert prosess.returncode == 0, prosess.stderr[-500:]
    svar = json.loads(prosess.stdout)
    assert svar["type"] == "tegnet"
    assert svar["tegning"]["png"]
    assert svar["tegning"]["elevtekst"] == [
        {"sti": "/linjestykker/0/merke", "tekst": "2 cm"},
        {"sti": "/vinkler/1/merke", "tekst": "60°"},
    ]


# ---------------------------------------------------------------------------
# Funnene fra reviewen 21.11.2026
# ---------------------------------------------------------------------------


def _strek(merke: str) -> dict[str, Any]:
    return figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0")],
        linjestykker=[L("A", "B", merke)],
    )


@pytest.mark.parametrize(
    "merke",
    [r"\({9}\,\mathrm{cm}\)", r"\(9\;\mathrm{cm}\)", r"\(9\text{ cm}\)", "9 cm", "9"],
)
def test_et_feil_maal_i_latex_fanges(merke: str) -> None:
    with pytest.raises(Figurfeil) as feil:
        tegn(_strek(merke))
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")


@pytest.mark.parametrize("merke", [r"\({4}\,\mathrm{cm}\)", r"\(4\;\mathrm{cm}\)", "4,0 cm"])
def test_et_riktig_maal_i_latex_godtas(merke: str) -> None:
    tegn(_strek(merke))


@pytest.mark.parametrize("merke", [r"\(\frac{8}{2}\) cm", "60°", "4 cm²", r"\(\sqrt{16}\) cm"])
def test_tall_som_ikke_kan_leses_som_maal_avvises(merke: str) -> None:
    with pytest.raises(Figurfeil) as feil:
        tegn(_strek(merke))
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")


@pytest.mark.parametrize(
    "merke",
    [r"\(x\)", r"\(x + 2\) cm", r"\(r - 1\)", "a", r"\(\alpha\)", r"\(2x\)", r"\(2\alpha\)"],
)
def test_ukjente_sjekkes_ikke_mot_figuren(merke: str) -> None:
    tegn(_strek(merke))


@pytest.mark.parametrize(
    "merke", ["AB: 8 cm", "8 centimeter", r"\(AB = 8\) cm", r"\(8 \text{ cm}\)", "AB 8 cm"]
)
def test_et_maal_med_navn_eller_ord_foran_avvises(merke: str) -> None:
    # Sluttreview 1, funn 1: AB er 4 lang, og merket sier 8. Før slapp det som en ukjent.
    with pytest.raises(Figurfeil) as feil:
        tegn(_strek(merke))
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")


@pytest.mark.parametrize("merke", [r"\(v = 60^\circ\)", "v: 60°", r"\(v = 60\)°"])
def test_et_gradtall_med_navn_foran_avvises(merke: str) -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        vinkler=[V("B", "C", "A", False, merke)],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/vinkler/0/merke")


def test_vinkelen_paa_grensen_godtar_begge_avrundingene() -> None:
    # Vinkelen ved A er eksakt 67,5°.
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "1", "0"), P("C", "1", "1 + sqrt(2)")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        vinkler=[V("A", "B", "C", False, "67°")],
    )
    tegn(data)
    data["vinkler"][0]["merke"] = "68°"
    tegn(data)
    data["vinkler"][0]["merke"] = "67,5°"
    tegn(data)
    data["vinkler"][0]["merke"] = "66°"
    with pytest.raises(Figurfeil):
        tegn(data)


def test_et_punkt_eleven_ikke_ser_nevnes_ikke() -> None:
    data = figur(
        punkter=[P("A", "0", "0", False), P("B", "4", "0", False), P("C", "0", "3", False)],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
    )
    uten = tegn(data)
    data["punkter"].append(P("D", "2", "0", False))
    med = tegn(data)
    assert "Punktet D" not in med.beskrivelse
    assert med.svg == uten.svg


def test_en_vinkel_uten_tegnede_bein_avvises() -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        vinkler=[V("A", "B", "C", True)],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("form", "/vinkler/0/fra")
    data["linjestykker"] = [L("A", "B"), L("A", "C")]
    tegn(data)


def test_et_maal_med_tallord_kontrolleres_mot_figuren() -> None:
    # R2 (sluttreview 2, funn 1): trekanten A=(0,0), B=(4,0), C=(0,3) med AB merket «seks cm».
    # Før ga et merke uten sifre ingen lengdekontroll, og tallkontrollen leste «seks» som 6.
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        linjestykker=[L("A", "B", "seks cm"), L("A", "C", "3 cm"), L("B", "C", "5 cm")],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")
    data["linjestykker"][0]["merke"] = "4 cm"
    tegn(data)


@pytest.mark.parametrize("merke", ["fire cm", "fire", "AB", "lengden"])
def test_et_merke_som_verken_er_maal_eller_ukjent_avvises(merke: str) -> None:
    with pytest.raises(Figurfeil) as feil:
        tegn(_strek(merke))
    assert feil.value.kode == "maal"


@pytest.mark.parametrize(
    "merke",
    [
        r"\(x\)",
        "a",
        "h cm",
        r"\(\alpha\)",
        r"\(x + 2\) cm",
        r"\(h\,\mathrm{cm}\)",
        r"\(h \text{ cm}\)",
        # Codex runde 2: m er en variabel her, ikke meter.
        r"\(m\)",
        r"\(2m\)",
        "m",
    ],
)
def test_ukjente_uten_sifre_godtas_fortsatt(merke: str) -> None:
    # Moteksempel (ADR-083): ukjente skal fortsatt ikke kontrolleres mot figuren.
    tegn(_strek(merke))


def test_et_gradtall_med_tallord_avvises() -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        vinkler=[V("B", "C", "A", False, "seksti grader")],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/vinkler/0/merke")


def test_en_vinkel_merket_med_en_ukjent_og_gradtegn_godtas() -> None:
    # Codex: \(\alpha^\circ\) er en ukjent, som \(\alpha\)°.
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        vinkler=[V("B", "C", "A", False, r"\(\alpha^\circ\)")],
    )
    tegn(data)


@pytest.mark.parametrize(
    "merke",
    [r"\(2\pi\)", r"\(2\pi\) cm", "2π cm", r"\(\pi\)", r"\(2\pi+x-x\)", r"\(2ϖ+x-x\)", r"\(x²\)"],
)
def test_et_maal_med_pi_avvises(merke: str) -> None:
    # Sluttreview runde 2, T6 (ADR-214): π er en konstant, ikke en ukjent. AB er 4 lang og merket
    # 2π; før ble merket lest som en ukjent og ikke kontrollert.
    with pytest.raises(Figurfeil) as feil:
        tegn(_strek(merke))
    assert (feil.value.kode, feil.value.sti) == ("maal", "/linjestykker/0/merke")


def test_en_vinkel_merket_med_pi_avvises() -> None:
    data = figur(
        punkter=[P("A", "0", "0"), P("B", "4", "0"), P("C", "0", "3")],
        mangekanter=[{"hjorner": ["A", "B", "C"], "fylt": False}],
        vinkler=[V("B", "C", "A", False, r"\(\pi\)")],
    )
    with pytest.raises(Figurfeil) as feil:
        tegn(data)
    assert (feil.value.kode, feil.value.sti) == ("maal", "/vinkler/0/merke")
