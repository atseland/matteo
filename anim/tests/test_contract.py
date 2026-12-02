"""Kontrakttester i skjøtene: brief-skjema, lint, layoutsjekk, tallformat og CLI-ens exit-koder."""

from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError

import campus_anim  # noqa: F401  (setter LaTeX-sti og standarder)
from campus_anim.brief import Brief, load_brief
from campus_anim.cli import main
from campus_anim.layout import check_state
from campus_anim.lint import lint_source
from campus_anim.theme import CAPTION, nb, nb_text

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples"

BRIEF = {
    "id": "test",
    "tittel": "T",
    "kurs": "1T",
    "familie": "A",
    "malgruppe": "VG1",
    "laeringsmal": "L",
    "beats": [{"id": "a", "skjerm": "s", "tekst": "t"}],
}


def test_brief_validerer_og_avviser():
    Brief.model_validate(BRIEF)
    with pytest.raises(ValidationError):
        Brief.model_validate({**BRIEF, "ukjent": 1})
    with pytest.raises(ValidationError):
        Brief.model_validate({**BRIEF, "familie": "Z"})
    with pytest.raises(ValidationError):
        Brief.model_validate({**BRIEF, "beats": [BRIEF["beats"][0], BRIEF["beats"][0]]})


def test_eksempelbriefene_er_gyldige():
    for d in EX.iterdir():
        if (d / "brief.yaml").exists():
            load_brief(d / "brief.yaml")


GOOD = """from campus_anim import *

class V(CampusScene):
    def construct(self):
        with self.beat("a"):
            self.play(Create(Circle()))
"""


def test_lint_godtar_god_scene():
    brief = Brief.model_validate(BRIEF)
    assert [i for i in lint_source(GOOD, brief) if i.level == "feil"] == []


@pytest.mark.parametrize(
    "snippet",
    [
        "from manimlib import *",
        "self.play(ShowCreation(c))",
        "CONFIG = {}",
        "class W(Scene):\n    pass",
        "self.frame.reorient(0)",
    ],
)
def test_lint_stopper_kjente_feil(snippet):
    errs = [i for i in lint_source(GOOD + "\n" + snippet + "\n") if i.level == "feil"]
    assert errs, snippet


def test_lint_beats_mot_brief():
    brief = Brief.model_validate({**BRIEF, "beats": [*BRIEF["beats"], {"id": "b", "skjerm": "s", "tekst": "t"}]})
    msgs = [i.message for i in lint_source(GOOD.replace('"a"', '"x"'), brief)]
    assert any("'x'" in m for m in msgs) and any("'a'" in m for m in msgs) and any("'b'" in m for m in msgs)


def test_norsk_tallformat():
    assert nb(12500.5, 2) == r"12\,500{,}50"
    assert nb(3.14159, 3) == "3{,}142"
    assert nb_text(1234567.891, 1) == "1 234 567,9"


def test_decimalnumber_er_norsk():
    from manim import DecimalNumber

    assert DecimalNumber(1234567.891, num_decimal_places=2)._get_num_string(1234567.891) == "1234567,89"
    d = DecimalNumber(10000, num_decimal_places=0)
    assert d._nb_gaps == [2]  # mellomrom etter "10"


def test_brieftekst_escapes_for_latex():
    from campus_anim.scene import tex_text

    assert tex_text("5 % rente & 3 # og 5 \\% ok, $a$") == "5 \\% rente \\& 3 \\# og 5 \\% ok, $a$"


def test_layout_tekst_delvis_over_fylt_figur():
    from manim import MathTex, Rectangle

    bar = Rectangle(width=1, height=3, fill_opacity=0.9)
    inside = MathTex("1").move_to(bar)
    half = MathTex("10\\,000").move_to(bar.get_top())
    kinds = [i.kind for i in check_state([bar, inside], caption=None, title=None, play=1, beat=None, t=0)]
    assert "tekst_over_figur" not in kinds
    kinds = [i.kind for i in check_state([bar, half], caption=None, title=None, play=1, beat=None, t=0)]
    assert "tekst_over_figur" in kinds


def test_layout_finner_overlapp_og_undertekstsone():
    from manim import UP, MathTex, Square

    a = MathTex("x^2+1")
    b = MathTex("y=3").move_to(a)
    issues = check_state([a, b], caption=None, title=None, play=1, beat=None, t=0)
    assert any(i.kind == "tekst_overlapp" for i in issues)

    sq = Square(1).move_to(CAPTION.center + UP * 0.1)
    issues = check_state([sq], caption=None, title=None, play=1, beat=None, t=0)
    assert any(i.kind == "i_undertekstsonen" for i in issues)

    far = MathTex("z").move_to(np.array([9.0, 0.0, 0.0]))
    issues = check_state([far], caption=None, title=None, play=1, beat=None, t=0)
    assert any(i.kind == "utenfor_bildet" and i.level == "feil" for i in issues)


@pytest.mark.slow
def test_cli_check_feiler_paa_overlapp(tmp_path):
    d = tmp_path / "overlapp"
    shutil.copytree(EX / "fullstendig-kvadrat", d, ignore=shutil.ignore_patterns("check", ".media", "out"))
    scene = d / "scene.py"
    scene.write_text(
        scene.read_text().replace(
            "self.play(Write(e0))",
            'self.play(Write(e0), Write(MathTex("OVERLAPP", font_size=60).move_to(e0)))',
        )
    )
    assert main(["check", str(d)]) == 1


def test_valuetracker_regnes_ikke_som_synlig():
    from manim import ValueTracker

    from campus_anim.layout import is_visible

    assert not is_visible(ValueTracker(500))


def test_tekst_som_liste_og_kapittel():
    brief = Brief.model_validate(
        {**BRIEF, "beats": [{"id": "a", "skjerm": "s", "tekst": ["Første bit.", "Andre bit."], "kapittel": "Start"}]}
    )
    b = brief.beat("a")
    assert b.deler == ["Første bit.", "Andre bit."]
    assert b.hele_teksten == "Første bit. Andre bit."
    assert b.kapittel == "Start"
    assert Brief.model_validate(BRIEF).beat("a").deler == ["t"]


def test_tom_tekstliste_avvises():
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Brief.model_validate({**BRIEF, "beats": [{"id": "a", "skjerm": "s", "tekst": []}]})


def test_tekst_i_video_er_av_som_standard_og_kan_slaas_paa():
    assert Brief.model_validate(BRIEF).tekst_i_video is False
    assert Brief.model_validate({**BRIEF, "tekst_i_video": True}).tekst_i_video is True
