"""Kontrakten for talen (V8): taletekst av tekstbiten, lydklippet som klokke, og hurtiglageret (ingen nytt API-kall)."""

from __future__ import annotations

import threading
import wave

import pytest
import yaml
from manim import FadeIn, Square, tempconfig

import campus_anim  # noqa: F401
from campus_anim import tale
from campus_anim.brief import Brief
from campus_anim.scene import ENV_BRIEF, CampusScene, reading_time


@pytest.mark.parametrize("bit, ord", [
    (r"Her er $\textcolor{PRIMARY}{\frac{1}{2}}$ og $\textcolor{SECONDARY}{\frac{1}{4}}$ fargelagt.",
     "Her er en halv og en fjerdedel fargelagt."),
    (r"$\frac{3}{5}$", "Tre femtedeler"),
    (r"$\textcolor{PRIMARY}{\frac{1}{2}}$ er blitt $\textcolor{PRIMARY}{\frac{3}{6}}$.",
     "En halv er blitt tre sjettedeler."),
    (r"$\textcolor{FOCUS}{3}$ er nevneren.", "Tre er nevneren."),
    (r"Gang med $\textcolor{OPERATION}{\text{3.}}$", "Gang med tre."),
    (r"Og mindre enn $1$.", "Og mindre enn én."),
    (r"$\frac{4}{8}+\frac{2}{8}=\frac{6}{8}$", "Fire åttendedeler pluss to åttendedeler er lik seks åttendedeler"),
    (r"Det blir $\frac{9}{24}$.", "Det blir ni tjuefiredeler."),
    (r"Fordi $40 : 8 = 5$.", "Fordi førti delt på åtte er lik fem."),
    ("Både 6 og 8 kan deles på 2.", "Både seks og åtte kan deles på to."),
])
def test_taletekst_leser_matte_som_norske_ord(bit, ord):
    assert tale.taletekst(bit) == ord


@pytest.mark.parametrize("bit, ord", [
    # Codex C-F5: nullen i 2,05 forsvant («To,fem»), og \leq ble «mindre enn eller lik q».
    (r"Tallet er $2{,}05$.", "Tallet er to komma null fem."),
    (r"Tallet er $2{,}5$.", "Tallet er to komma fem."),
    (r"Tallet er $0{,}25$.", "Tallet er null komma tjuefem."),
    (r"$x \leq 3$", "X mindre enn eller lik tre"),
    (r"$x \geq 3$", "X større enn eller lik tre"),
    (r"$x \le 3$", "X mindre enn eller lik tre"),
])
def test_desimaltall_og_ulikheter_leses_riktig(bit, ord):
    assert tale.taletekst(bit) == ord


def test_ukjent_kommando_med_kjent_prefiks_gir_feil():
    with pytest.raises(ValueError, match="Ukjent LaTeX"):
        tale.taletekst(r"$a \leqslant b$")


def test_nevnere_fra_13_til_19_leses_som_bokmål():
    # Opus-review av T13b, F1: 13 til 19 falt tilbake til «trettendel».
    assert tale.taletekst(r"$\frac{1}{13}$") == "En trettendedel"
    assert tale.taletekst(r"$\frac{2}{17}$") == "To syttendedeler"


def test_taletekst_nekter_det_den_ikke_kan():
    with pytest.raises(ValueError, match="tale:"):
        tale.taletekst(r"$\sqrt{2}$")
    with pytest.raises(ValueError, match="tale:"):
        tale.taletekst(r"$\frac{1}{x}$")
    with pytest.raises(ValueError, match="tale:"):
        tale.taletekst(r"$\frac{3}{1}$")


def _brief(**ekstra) -> dict:
    return {"id": "t", "tittel": "T", "kurs": "8. trinn", "familie": "A", "malgruppe": "8. trinn", "laeringsmal": "L",
            "beats": [{"id": "a", "skjerm": "s", "tekst": [r"$\frac{3}{5}$ og så", "to"], **ekstra}]}


def test_briefen_kan_overstyre_taleteksten_for_én_bit():
    b = Brief.model_validate({**_brief(tale={1: "tre femdeler, sa han"})})
    assert b.beats[0].taletekst(0) == "tre femdeler, sa han"
    assert b.beats[0].taletekst(1) == "To"


def _wav(sti, sek: float):
    with wave.open(str(sti), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(tale.SAMPLE_RATE)
        w.writeframes(b"\x00\x00" * int(tale.SAMPLE_RATE * sek))


def test_klippet_er_klokka_pluss_ett_bilde():
    from manim import config
    assert reading_time("en to tre", 1.3) == pytest.approx(1.3 + 1 / config.frame_rate)
    assert reading_time("en to tre") == pytest.approx(3 / 2.5 + 1.0)  # uten klipp som før


def test_hurtiglageret_kaller_ikke_api_to_ganger(tmp_path, monkeypatch):
    kall = []

    def falsk(tekst):
        kall.append(tekst)
        return b"\x00\x00" * tale.SAMPLE_RATE, {}  # ett sekund stillhet

    monkeypatch.setattr(tale, "_hent", falsk)
    a = tale.klipp(tmp_path, "Hei.")
    b = tale.klipp(tmp_path, "Hei.")
    assert len(kall) == 1 and a.wav == b.wav and a.varighet_s == pytest.approx(1.0)
    assert tale.lager_nokkel("Hei.") != tale.lager_nokkel("Hei!")


def test_to_samtidige_skrivinger_bruker_hver_sin_midlertidige_fil(tmp_path, monkeypatch):
    # Codex C-F6: begge manglet samme klipp og skrev til samme `.wav.tmp`, så den ene kunne gi filen endelig navn
    # mens den andre skrev. Begge tråder er forbi «finnes ikke» før noen skriver.
    stopp = threading.Barrier(2)
    navn: list[str] = []
    apne = wave.open

    def falsk(tekst):
        stopp.wait(timeout=10)
        return b"\x00\x00" * tale.SAMPLE_RATE, {}

    def spor(fil, modus=None):
        if modus == "wb":
            navn.append(str(fil))
        return apne(fil, modus)

    monkeypatch.setattr(tale, "_hent", falsk)
    monkeypatch.setattr(tale.wave, "open", spor)
    feil: list[BaseException] = []

    def kjor():
        try:
            tale.klipp(tmp_path, "Hei.")
        except BaseException as e:  # noqa: BLE001
            feil.append(e)

    trader = [threading.Thread(target=kjor) for _ in range(2)]
    for t in trader:
        t.start()
    for t in trader:
        t.join()
    assert not feil
    assert len(navn) == 2 and len(set(navn)) == 2
    assert [p.name for p in tmp_path.iterdir() if p.name.endswith(".tmp")] == []
    assert tale.klipp(tmp_path, "Hei.").varighet_s == pytest.approx(1.0)


def test_scenen_venter_ut_klippet_og_hver_bit_har_lyd(tmp_path, monkeypatch):
    lengder = {"Tre femtedeler og så": 3.0, "To": 5.0}
    monkeypatch.setattr(tale, "_hent", lambda t: (b"\x00\x00" * int(tale.SAMPLE_RATE * lengder[t]), {}))
    path = tmp_path / "brief.yaml"
    path.write_text(yaml.safe_dump({**_brief(), "tale": True}, allow_unicode=True), "utf-8")
    monkeypatch.setenv(ENV_BRIEF, str(path))

    class Tale(CampusScene):
        def construct(self):
            self._tale_lager = tmp_path / "tale"
            with self.beat("a"):
                self.play(FadeIn(Square()), run_time=0.5)
                self.neste_tekst()

    with tempconfig({"dry_run": True, "write_to_movie": False, "disable_caching": True, "quality": "low_quality"}):
        s = Tale()
        s.render()
    t = {x["del"]: x for x in s._tekster}
    assert t[1]["start"] - t[0]["start"] >= 3.0  # første bit står minst klippets lengde
    assert s.time - t[1]["start"] >= 5.0 - 0.02  # videoen er minst like lang som siste klipp
    assert t[0]["lyd_s"] == 3.0


def test_tall_over_tjue_og_over_hundre(monkeypatch):
    assert tale.taletekst("Tallet er 21 og 99.") == "Tallet er tjueén og nittini."
    with pytest.raises(ValueError, match="tale:"):
        tale.taletekst("Tallet er 100.")


def test_sperren_gir_feil_i_stedet_for_api_kall(tmp_path, monkeypatch):
    monkeypatch.setenv(tale.ENV_INGEN_KALL, "1")
    monkeypatch.setattr(tale, "_hent", lambda t: pytest.fail("kalte API-et"))
    with pytest.raises(RuntimeError, match="sperrer"):
        tale.klipp(tmp_path, "Hei.")


def test_avbrutt_skriving_etterlater_ikke_et_halvt_klipp(tmp_path, monkeypatch):
    def feiler(*a, **k):
        raise OSError("avbrutt")
    monkeypatch.setattr(tale, "_hent", lambda t: (b"\x00\x00" * 100, {}))
    monkeypatch.setattr(tale.json, "dumps", feiler)  # feiler etter at wav er skrevet
    with pytest.raises(OSError):
        tale.klipp(tmp_path, "Hei.")
    assert not list(tmp_path.glob("*.wav"))
