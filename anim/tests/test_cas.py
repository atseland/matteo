"""Kontrakt for Giac-laget: tre utfall for regnesteg, briefens regning, og at check stopper feil matte."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
from pydantic import ValidationError

import campus_anim  # noqa: F401
from campus_anim import cas
from campus_anim.brief import Brief
from campus_anim.cli import main

EX = Path(__file__).resolve().parents[1] / "examples"
pytestmark = pytest.mark.skipif(not cas.giac_available(), reason="Giac er ikke installert")


@pytest.mark.parametrize(
    ("prev", "new", "status"),
    [
        ("x^2+6*x+5=0", "(x+3)^2-4=0", "ok"),
        ("x^2+6*x+5=0", "(x+3)^2-3=0", "feil"),
        ("(x+3)^2=4", "x+3=2 or x+3=-2", "ok"),
        ("x+3=2 or x+3=-2", "x=-1", "feil"),  # mistet en løsning
        ("2*x=8", "x=4", "ok"),
        ("exp(x)=2", "x=ln(2)", "ok"),
        ("((3+h)^2-4*(3+h)+5-2)/h", "h+2", "ok"),
        ("((3+h)^2-4*(3+h)+5-2)/h", "h+3", "feil"),
        ("sin(x)^2+cos(x)^2", "1", "ok"),
        ("x^2<4", "-2<x<2", "uavklart"),
    ],
)
def test_compare_tre_utfall(prev, new, status):
    assert cas.compare(prev, new).status == status


def test_avrunding_krever_toleranse():
    defs = [("laan", "200000")]
    expr = "laan*0.05*1.05^5/(1.05^5-1)"
    assert cas.compare(expr, "46195", defs).status == "feil"
    assert cas.compare(expr, "46195", defs, tol=0.5).status == "ok"


def test_lukket_utsagn_sjekkes_alene():
    assert cas.check_claim("limit(h+2,h,0)=2").status == "ok"  # type: ignore[union-attr]
    assert cas.check_claim("limit(h+2,h,0)=3").status == "feil"  # type: ignore[union-attr]
    assert cas.check_claim("2=2*3+b") is None  # har en ukjent


def test_regning_i_rekkefolge_med_lister():
    vals = cas.evaluate([("laan", "200000"), ("rente", "0.05"), ("renter", "seq(rente*(laan-40000*(k-1)),k,1,5)")])
    assert vals["renter"].as_list() == pytest.approx([10000, 8000, 6000, 4000, 2000])


def test_syntaksfeil_gir_tydelig_feil():
    with pytest.raises(cas.CasError, match="forstår ikke"):
        cas.run(["2+"])


def test_tall_i_tex():
    assert cas.numbers_in_tex(r"{{x^2}} {{+6x}} = 250\,000 + 3{,}14") == {2.0, 6.0, 250000.0, 3.14}
    assert cas.numbers_in_giac("x1^2+6*x") == {2.0, 6.0}


def test_brief_regning_navn():
    base = {
        "id": "t",
        "tittel": "T",
        "kurs": "1T",
        "familie": "A",
        "malgruppe": "m",
        "laeringsmal": "l",
        "beats": [{"id": "a", "skjerm": "s", "tekst": "t"}],
    }
    Brief.model_validate({**base, "regning": [{"navn": "laan", "giac": "200000", "forventet": [1, 2]}]})
    for bad in ({"navn": "x", "giac": "1"}, {"navn": "pi", "giac": "1"}):
        with pytest.raises(ValidationError):
            Brief.model_validate({**base, "regning": [bad]})
    with pytest.raises(ValidationError):
        Brief.model_validate({**base, "regning": [{"navn": "ab", "giac": "1"}, {"navn": "ab", "giac": "2"}]})


def _copy(tmp_path: Path, name: str) -> Path:
    d = tmp_path / name
    shutil.copytree(EX / "fullstendig-kvadrat", d, ignore=shutil.ignore_patterns("check", ".media", "out"))
    return d


@pytest.mark.slow
def test_check_stopper_feil_regnesteg(tmp_path):
    d = _copy(tmp_path, "feil-steg")
    scene = d / "scene.py"
    scene.write_text(scene.read_text().replace('"(x+3)^2-4=0")', '"(x+3)^2-3=0")'))
    assert main(["check", str(d)]) == 1
    report = json.loads((d / "check" / "rapport.json").read_text())
    assert any(f["kind"] == "cas_steg" for f in report["funn"])


@pytest.mark.slow
def test_check_advarer_naar_bare_tex_er_feil(tmp_path):
    d = _copy(tmp_path, "feil-tex")
    scene = d / "scene.py"
    scene.write_text(scene.read_text().replace(r'eq(r"{{(x+3)^2}} {{-4}} {{=0}}"', r'eq(r"{{(x+3)^2}} {{-7}} {{=0}}"'))
    main(["check", str(d)])
    report = json.loads((d / "check" / "rapport.json").read_text())
    assert any(f["kind"] == "cas_tall_ulik" for f in report["funn"])
    assert report["cas"]["steg"]["ok"] > 0


@pytest.mark.slow
def test_check_stopper_feil_forventet_verdi(tmp_path):
    d = _copy(tmp_path, "feil-regning")
    brief = d / "brief.yaml"
    brief.write_text(
        brief.read_text() + '\nregning:\n  - navn: svar\n    giac: "solve(x^2+6*x+5=0,x)"\n    forventet: [-5, -2]\n'
    )
    assert main(["check", str(d)]) == 1


def test_likhetstegn_inni_giac_kall_er_ikke_en_likning():
    assert cas.compare("subst(x^2+1,x=3)", "10").status == "ok"
    assert cas.compare("sum(k,k=1..5)", "15").status == "ok"
    assert cas.check_claim("subst(x^2+1,x=3)=11").status == "feil"  # type: ignore[union-attr]
    assert cas.check_claim("subst(x^2+1,x=3)") is None
