"""Kontrakten for tekstklokka (regel V1-V3): hver tekstbit står minst klokka ut, animasjonen går mens teksten står,
og beatet slutter uten fast pause. Scenen kjøres uten å rendre bilder (dry_run), så tidene er motorens egne."""

from __future__ import annotations

import pytest
import yaml
from manim import FadeIn, Square, tempconfig

import campus_anim  # noqa: F401  (setter LaTeX-sti og standarder)
from campus_anim.scene import ENV_BRIEF, MAKS_ORD_PER_BIT, CampusScene, reading_time, reading_words

BRIEF = {
    "id": "klokke",
    "tittel": "T",
    "kurs": "8. trinn",
    "familie": "A",
    "malgruppe": "8. trinn",
    "laeringsmal": "L",
    "beats": [{"id": "a", "skjerm": "s", "tekst": ["en to tre fire fem", "seks sju"]}],
}


def test_klokka_er_ord_delt_paa_tempo_pluss_pause():
    assert reading_time("en to tre fire fem") == pytest.approx(5 / 2.5 + 1.0)
    assert reading_time("Ja.") == pytest.approx(2.0)  # minst MIN_S
    assert reading_words("Løs $x^2+6x=0$ nå") == 5  # hvert ledd i formelen teller som ett ord
    assert MAKS_ORD_PER_BIT == 8


def _kjor(tmp_path, monkeypatch, animasjon_s: float) -> CampusScene:
    path = tmp_path / "brief.yaml"
    path.write_text(yaml.safe_dump(BRIEF, allow_unicode=True), "utf-8")
    monkeypatch.setenv(ENV_BRIEF, str(path))

    class Klokke(CampusScene):
        def construct(self):
            with self.beat("a"):
                self.play(FadeIn(Square()), run_time=animasjon_s)
                self.neste_tekst()

    with tempconfig({"dry_run": True, "disable_caching": True, "media_dir": str(tmp_path / "media")}):
        scene = Klokke()
        scene.render()
    return scene


def test_lang_animasjon_gaar_mens_teksten_staar_og_beatet_slutter_uten_pause(tmp_path, monkeypatch):
    scene = _kjor(tmp_path, monkeypatch, 4.0)
    forste, andre = scene._tekster
    # Animasjonen venter ikke på lesingen: bit 2 kommer rett etter animasjonen (0,4 s innfading + 4 s).
    assert andre["start"] == pytest.approx(4.4, abs=0.05)
    # Siste bit står klokka ut (2 ord gir MIN_S = 2 s), så slutter beatet. Ingen fast pause etterpå.
    assert scene.time == pytest.approx(andre["start"] + 2.0, abs=0.05)
    assert forste["start"] == pytest.approx(0.0, abs=0.05)


def test_kort_animasjon_venter_paa_klokka_foer_neste_tekstbit(tmp_path, monkeypatch):
    scene = _kjor(tmp_path, monkeypatch, 1.0)
    _, andre = scene._tekster
    # Bit 1 har 5 ord: 5 / 2,5 + 1 = 3 s fra den kom, selv om animasjonen var ferdig etter 1,4 s.
    assert andre["start"] == pytest.approx(3.0, abs=0.05)


def test_fargemerking_beholder_lesetid_og_bruker_paletten():
    from campus_anim.scene import _tekstfarger
    from campus_anim.theme import PRIMARY

    tekst = r"Se på $\textcolor{PRIMARY}{\text{den blå biten}}$"
    assert reading_time(tekst) == reading_time("Se på den blå biten")
    assert _tekstfarger(tekst) == rf"Se på $\textcolor{{{PRIMARY}}}{{\text{{den blå biten}}}}$"
    assert rf"\textcolor[HTML]{{{PRIMARY[1:]}}}" in _tekstfarger(tekst, latex=True)
    with pytest.raises(ValueError, match="Ukjent tekstfarge"):
        _tekstfarger(r"$\textcolor{BLUE}{3}$")


def test_punktum_etter_fargemerket_formel_er_ikke_et_ord():
    assert reading_words(r"Nevnerne er 12 og $\textcolor{FOCUS}{4}$.") == reading_words("Nevnerne er 12 og 4.")
    assert reading_time(r"Nevnerne er 12 og $\textcolor{FOCUS}{4}$.") == reading_time("Nevnerne er 12 og 4.")


def _sjekk_farger(tmp_path, monkeypatch, bruk_play: bool):
    from manim import Circle, Wait
    from campus_anim.scene import ENV_CHECK_DIR
    from campus_anim.theme import PALETT

    brief = {**BRIEF, "beats": [{"id": "a", "skjerm": "s", "tekst": [r"Se på $\textcolor{PRIMARY}{\text{den blå}}$ figuren"]}]}
    path = tmp_path / "brief.yaml"
    path.write_text(yaml.safe_dump(brief, allow_unicode=True), "utf-8")
    monkeypatch.setenv(ENV_BRIEF, str(path))
    monkeypatch.setenv(ENV_CHECK_DIR, str(tmp_path / "sjekk"))
    (tmp_path / "sjekk" / "frames").mkdir(parents=True)

    class Farge(CampusScene):
        def construct(self):
            with self.beat("a"):
                if bruk_play:
                    self.play(FadeIn(Circle(color=PALETT["PRIMARY"])), run_time=0.5)
                else:
                    self.add(Circle(color=PALETT["PRIMARY"]))  # ikke en animasjon: bare lagt til
                self.hold(2)

    with tempconfig({"dry_run": True, "disable_caching": True, "media_dir": str(tmp_path / "media")}):
        scene = Farge()
        scene.render()
    return [i for i in scene._issues + scene._pending if i.kind == "tekstfarge_mangler_i_bildet"]


def test_fargesjekken_ser_objekt_lagt_til_med_add_naar_scenen_bare_holder(tmp_path, monkeypatch):
    assert _sjekk_farger(tmp_path, monkeypatch, bruk_play=False) == []
