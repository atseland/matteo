"""Kontrastsjekken mot den hvite bakgrunnen: slår ut på det som forsvinner, og ikke på det som synes."""

from campus_anim.theme import apply_defaults

apply_defaults()

from manim import WHITE, YELLOW, Line, MathTex, Square, SurroundingRectangle, UP, RIGHT  # noqa: E402

from campus_anim.layout import check_state  # noqa: E402
from campus_anim.theme import BG, PRIMARY, TEXT  # noqa: E402


def _kinds(*mobs):
    return [i.kind for i in check_state(list(mobs), caption=None, title=None, play=1, beat=None, t=0.0)]


def test_hvit_linje_og_gul_ramme_flagges():
    assert "lav_kontrast_linje" in _kinds(Line(color=WHITE))
    assert "lav_kontrast_linje" in _kinds(SurroundingRectangle(Square(1), color=YELLOW))


def test_rollefarger_flagges_ikke():
    assert _kinds(Line(-RIGHT, RIGHT, color=TEXT), MathTex("x", color=PRIMARY).shift(UP * 2)) == []


def test_hvit_tekst_flagges_bare_utenfor_fylt_flate():
    assert "lav_kontrast_tekst" in _kinds(MathTex("1", color=WHITE))
    bit = Square(2, fill_color=PRIMARY, fill_opacity=1, stroke_width=0)
    assert "lav_kontrast_tekst" not in _kinds(bit, MathTex("1", color=BG))


def test_standardfarge_er_text_og_brokstreken_har_kant():
    m = MathTex(r"\frac{1}{2}")
    strek = [sm for sm in m.family_members_with_points() if sm.get_stroke_width() > 0]
    assert strek, "brøkstreken skal ha kant"
    assert all(sm.get_fill_color().to_hex().lower() == TEXT.lower() for sm in m.family_members_with_points())


def test_uthevinger_er_focus_som_standard():
    from manim import Indicate

    from campus_anim.theme import FOCUS

    assert str(Indicate(Square(1)).color).lower() == FOCUS.lower()
