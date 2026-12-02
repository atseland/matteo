"""CampusScene: grunnklassen alle videoscener arver fra.

Gir tittel, undertekst per beat (fra briefen), lesetid, og layoutsjekk med bilder når CLI-en kjører `check`.
"""

from __future__ import annotations

import inspect
import json
import os
import re
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from manim import (
    config,
    DOWN,
    UP,
    FadeIn,
    FadeOut,
    MathTex,
    Mobject,
    Scene,
    Tex,
    VGroup,
    VMobject,
    Wait,
    Write,
)
from PIL import Image

from . import cas, tale
from .brief import Beat, Brief, load_brief
from .env import ENV_RAPPORT
from .layout import Issue, check_state, dedupe
from .theme import BG, CAPTION, MUTED, PALETT, TEXT, TITLE

ENV_BRIEF = "CAMPUS_ANIM_BRIEF"
ENV_CHECK_DIR = "CAMPUS_ANIM_CHECK_DIR"

CAPTION_FONT_SIZE = 36
CAPTION_PARBOX = "27em"

# Tekstklokka: hvor lenge en tekstbit står før neste endring. Én regel for alle videoene (ADR-030, ADR-052), og
# dette er det eneste stedet tallene står. Reglene og grunnlaget: .claude/skills/manim-video/references/regler.md.
# - ORD_PER_S: 2,5 ord/s er planleggingsklokka for manus skrevet som tale (T1, eieren 2026-11-26). Den ligger mellom
#   eierens egne videoer (2,8 ord/s) og forskningen for barn og norsk tale (2,1-2,3 ord/s), research/k6-tempo.md.
# - PAUSE_S og MIN_S: fast tillegg per tekstbit for innfading og for at blikket skal flytte seg fra bildet til teksten
#   (Claudes forslag 2026-11-26).
# Animasjonen går mens teksten står (T3, eieren 2026-11-26). Det er ikke lenger noen fast pause etter hvert beat.
# Når tale kommer, blir lengden på lydklippet klokka i stedet for ordtellingen (T2, ikke bygget).
ORD_PER_S = 2.5
PAUSE_S = 1.0
MIN_S = 2.0
MAKS_ORD_PER_BIT = 8  # flere ord i én tekstbit gir advarsel: del teksten (liste i briefen), T3
_MATH_OPS = re.compile(r"=|<|>|\\le|\\ge|\+|-|\\cdot|\\times|\\frac|\\lim|\\int|\\sum")


_TEKSTFARGE = re.compile(r"\\textcolor\{([^{}]+)\}")
_ORD_I_MATTE = re.compile(r"\\text\{([^{}]+)\}")
_TEKSTROLLER = {rolle: farge for rolle, farge in PALETT.items() if farge.startswith("#") and farge not in (BG, TEXT)}


def _tekstfarger(tekst: str, *, latex: bool = False) -> str:
    """Samme palettrolle til KaTeX i appen og xcolor i den innbrente teksten."""
    def farge(match: re.Match[str]) -> str:
        rolle = match[1]
        if rolle not in _TEKSTROLLER:
            raise ValueError(f"Ukjent tekstfarge '{rolle}'. Bruk en rolle fra palett/palett.json.")
        hexkode = _TEKSTROLLER[rolle]
        return rf"\textcolor[HTML]{{{hexkode[1:]}}}" if latex else rf"\textcolor{{{hexkode}}}"

    return _TEKSTFARGE.sub(farge, tekst)


def reading_words(text: str) -> float:
    """Ord i teksten. Hvert ledd i en formel teller som ett ord ($x^2+6x=0$ er tre: x², 6x og 0)."""
    # Tegnsetting som står alene (punktum etter en fargemerket formel) er ikke et ord.
    words = sum(1 for w in re.sub(r"\$[^$]*\$", " ", text).split() if re.search(r"\w", w))
    for seg in re.findall(r"\$([^$]*)\$", text):
        seg = _TEKSTFARGE.sub("", seg)
        ord_i_matte = _ORD_I_MATTE.findall(seg)
        math = _ORD_I_MATTE.sub("", seg).strip("{} ")
        words += sum(len(tekst.split()) for tekst in ord_i_matte)
        if math:
            words += 1 + len(_MATH_OPS.findall(math))
    return words


def reading_time(text: str, klipp_s: float | None = None) -> float:
    """Tekstklokka: hvor lenge tekstbiten står minst. Uten tale ord / ORD_PER_S + PAUSE_S (minst MIN_S). Med tale er
    lydklippet klokka (V8): klippets lengde pluss ett bilde, fordi Manim runder stille venting ned til hele bilder."""
    if klipp_s is not None:
        return klipp_s + 1 / config.frame_rate
    return max(MIN_S, reading_words(text) / ORD_PER_S + PAUSE_S)


_TEX_SPECIAL = re.compile(r"(?<!\\)([%&#])")


def tex_text(text: str) -> str:
    """Gjør brieftekst trygg for LaTeX tekstmodus: % & # escapes (5 % -> 5 \\%). Matte i $...$ beholdes."""
    return _TEX_SPECIAL.sub(r"\\\1", text)


def make_caption(text: str) -> Mobject:
    cap = Tex(
        rf"\parbox{{{CAPTION_PARBOX}}}{{\centering {_tekstfarger(tex_text(text), latex=True)}}}",
        font_size=CAPTION_FONT_SIZE,
        color=TEXT,
    )
    CAPTION.place(cap, buff=0.05)
    cap.campus_role = "caption"  # type: ignore[attr-defined]
    return cap


_TRANSFORMS = re.compile(
    r"\b(diff|derive|integrate|int|limit|sum|product|seq|map|subst|solve|csolve|normal_cdf|normald_cdf|binomial"
    r"|binomial_cdf|comb|nCr|perm|evalf|simplify|normal|factor|expand|partfrac|taylor|series)\s*\("
)


def _nums(xs: set[float]) -> str:
    return ", ".join(f"{x:g}" for x in sorted(xs)) or "ingen"


class CampusScene(Scene):
    """Arv fra denne. Skriv `construct` som vanlig Manim, og del den i beats:

    with self.beat("intro"):
        self.play(...)
    """

    brief: Brief

    def setup(self) -> None:
        super().setup()
        self.brief = self._load_brief()
        self._caption: Mobject | None = None
        self._title: Mobject | None = None
        self._beat: str | None = None
        self._beats_seen: list[str] = []
        self._beat_times: dict[str, tuple[float, float]] = {}
        self._play_no = 0
        self._issues: list[Issue] = []
        self._frames: list[tuple[int, str | None, float, Path]] = []
        self._values: dict[str, cas.Value] | None = None
        self._chains: dict[str, str] = {}
        self._cas_log: list[dict[str, Any]] = []
        self._pending: list[Issue] = []  # Giac-funn venter på neste play, så de får riktig beat
        self._cas_pending: list[dict[str, Any]] = []  # Giac-logg venter på neste play av samme grunn
        self._deler: list[str] = []
        self._del_i = 0
        self._les_start = 0.0
        self._lest = True
        self._tekster: list[dict[str, Any]] = []
        self._klipp: tale.Klipp | None = None  # lydklippet til tekstbiten som vises (bare med tale)
        self._tale_lager = Path(inspect.getfile(type(self))).parent / "tale"
        self._farger_igjen: set[str] = set()
        check_dir = os.environ.get(ENV_CHECK_DIR)
        self._check_dir = Path(check_dir) if check_dir else None
        rapport = os.environ.get(ENV_RAPPORT)
        self._rapport_sti = Path(rapport) if rapport else None
        if self._check_dir:
            (self._check_dir / "frames").mkdir(parents=True, exist_ok=True)

    # --- brief -------------------------------------------------------------------------------------------------
    def _load_brief(self) -> Brief:
        env = os.environ.get(ENV_BRIEF)
        path = Path(env) if env else Path(inspect.getfile(type(self))).parent / "brief.yaml"
        if not path.exists():
            raise FileNotFoundError(f"Fant ikke briefen: {path}")
        return load_brief(path)

    # --- tittel og undertekst ------------------------------------------------------------------------------------
    def show_title(self, hold: float = 1.5) -> Mobject:
        """Vis tittel (og undertittel) stort, og flytt tittelen opp i tittelsonen. Kall den først i construct."""
        big = Tex(tex_text(self.brief.tittel), font_size=56, color=TEXT)
        parts: list[VMobject] = [big]
        if self.brief.undertittel:
            parts.append(Tex(tex_text(self.brief.undertittel), font_size=32, color=MUTED))
        VGroup(*parts).arrange(DOWN, buff=0.35)
        self.play(Write(big))
        if len(parts) > 1:
            self.play(FadeIn(parts[1], shift=UP * 0.15))
        self.wait(hold)
        small = Tex(tex_text(self.brief.tittel), font_size=32, color=MUTED)
        TITLE.place(small, align="top_left", buff=0.0)
        anims: list[Any] = [big.animate.become(small)]
        if len(parts) > 1:
            anims.append(FadeOut(parts[1]))
        self._title = big
        self.play(*anims, run_time=0.8)
        return big

    def set_caption(self, text: str | None) -> None:
        """Bytt undertekst. Brukes av beat(); kall direkte bare for tekst som ikke står i briefen."""
        new = make_caption(text) if text else None
        if new is not None and not self.brief.tekst_i_video:
            # Usynlig, men med samme toning og sone: tidene, rapporten og layoutsjekken blir som med tekst.
            new.set_opacity(0)
        old, self._caption = self._caption, new  # sett før play, så sjekken vet hva som er undertekst
        anims = []
        if old is not None:
            anims.append(FadeOut(old, run_time=0.3))
        if new is not None:
            anims.append(FadeIn(new, run_time=0.4))
        if anims:
            self.vis(*anims, run_time=0.4)

    @contextmanager
    def beat(self, beat_id: str, *, caption: bool = True) -> Iterator[Beat]:
        """Ett steg i videoen. Viser beatets første tekstbit og sørger for at hver bit står tekstklokka ut.

        Animasjonene går mens teksten står. self.neste_tekst() venter til biten som vises har stått tekstklokka ut, og
        viser så neste. Beatet slutter når siste bit har stått ut, uten fast pause. self.les() venter eksplisitt (før
        noe som ikke skal skje før teksten er lest), og self.hold(s) holder et resultat.
        """
        b = self.brief.beat(beat_id)
        self._beat = beat_id
        self._beats_seen.append(beat_id)
        t0 = self.time
        self._deler = b.deler if caption else []
        self._del_i = 0
        if self._deler:
            self._vis_tekstbit(0)
        else:
            self._lest = True
        yield b
        while self._deler and self._del_i < len(self._deler) - 1:
            self._advar("tekstbit_ikke_vist", f"tekstbit {self._del_i + 2} ble ikke vist med self.neste_tekst(); "
                        "motoren viste den på slutten av beatet")
            self.neste_tekst()
        self.les()
        self._slutt_tekst()
        self._beat_times[beat_id] = (t0, self.time)

    # --- lesing ----------------------------------------------------------------------------------------------------
    def _vis_tekstbit(self, i: int) -> None:
        self._slutt_tekst()
        tekst = self._deler[i]
        apptekst = _tekstfarger(tekst)
        if self._check_dir is not None:
            self._farger_igjen = set(_TEKSTFARGE.findall(tekst))
        self._klipp = None
        if self.brief.tale:
            beat = self.brief.beat(self._beat)
            self._klipp = tale.klipp(self._tale_lager, beat.taletekst(i))
            self.add_sound(str(self._klipp.wav), time_offset=0)  # samtidig med at teksten tones inn
        self.set_caption(tekst)
        self._del_i = i
        self._les_start = self.time - 0.4  # teksten tones inn over 0,4 s
        self._lest = False
        start = round(float(self.time) - 0.4, 2) + 0.0  # + 0.0: -0.0 blir 0.0
        self._tekster.append({"beat": self._beat, "del": i, "tekst": apptekst, "start": start})
        if self._klipp:
            self._tekster[-1]["lyd_s"] = round(self._klipp.varighet_s, 2)
        maks = self.brief.maks_ord_per_bit if self.brief else MAKS_ORD_PER_BIT
        if self._check_dir is not None and reading_words(tekst) > maks:
            self._advar("lang_tekstbit", f"tekstbiten har {reading_words(tekst):.0f} ord (maks {maks}). "
                        "Del den i to (tekst som liste i briefen).")

    def _slutt_tekst(self) -> None:
        if self._tekster and "slutt" not in self._tekster[-1]:
            if self._farger_igjen:
                self._sjekk_tekstfarger()
            if self._farger_igjen:
                roller = ", ".join(sorted(self._farger_igjen))
                self._advar("tekstfarge_mangler_i_bildet", f"tekstbit {self._del_i + 1}: {roller} mangler i bildet")
                self._farger_igjen.clear()
            self._tekster[-1]["slutt"] = round(float(self.time), 2)

    def les(self) -> None:
        """Vent til tekstbiten som vises har stått tekstklokka ut (minus tiden den alt har stått)."""
        if self._lest or not self._deler:
            self._lest = True
            return
        self._lest = True
        klipp_s = self._klipp.varighet_s if self._klipp else None
        rest = reading_time(self._deler[self._del_i], klipp_s) - (self.time - self._les_start)
        if rest <= 0:
            return
        if rest > 2.0 and not self._har_innhold():
            self._advar("lesing_tom_scene", f"teksten leses over en tom scene i {rest:.1f} s. Vis bildet teksten "
                        "omtaler først (self.vis), eller la forrige bilde stå.")
        self.wait(rest)

    def neste_tekst(self) -> None:
        """Vis neste tekstbit i beatet (tekst som liste i briefen). Venter til den forrige har stått klokka ut."""
        if self._del_i + 1 >= len(self._deler):
            raise IndexError(f"beat '{self._beat}' har ikke flere tekstbiter (har {len(self._deler)})")
        self.les()
        self._vis_tekstbit(self._del_i + 1)

    def hold(self, seconds: float = 3.0) -> None:
        """Hold bildet stille, f.eks. et resultat eleven skal få se (3 til 5 s for det viktigste)."""
        self.wait(seconds)

    def vis(self, *animations: Any, **kwargs: Any) -> None:
        """Det samme som play. Fra tiden da play ventet på lesingen (før 2026-11-26); beholdt så scenene virker."""
        self.play(*animations, **kwargs)

    def _har_innhold(self) -> bool:
        skip = {id(self._title), id(self._caption)}
        for m in self.mobjects:
            if id(m) in skip:
                continue
            for sm in m.get_family():
                if isinstance(sm, VMobject) and sm.has_points() and (
                    sm.get_fill_opacity() > 0.05 or sm.get_stroke_opacity() > 0.05
                ):
                    return True
        return False

    def _advar(self, kind: str, msg: str) -> None:
        if self._check_dir is not None:
            self._pending.append(Issue("advarsel", kind, msg, self._play_no + 1, self._beat, float(self.time)))

    def clear_stage(self, *keep: Mobject, run_time: float = 0.6) -> None:
        """Fjern alt unntatt tittel, undertekst og det du sender inn (f.eks. self.clear_stage(axes, graph))."""
        kept = {id(self._title), id(self._caption)}
        if any(not isinstance(k, Mobject) for k in keep):
            raise TypeError("clear_stage tar objekter som skal beholdes. Tid gis som run_time=0.6.")
        for k in keep:
            kept.update(id(f) for f in k.get_family())
        mobs = [m for m in self.mobjects if id(m) not in kept]
        if mobs:
            self.vis(*[FadeOut(m) for m in mobs], run_time=run_time)

    @staticmethod
    def allow_overlap(*mobs: Mobject) -> None:
        """Merk objekter som bevisst ligger oppå noe (f.eks. etikett inni en søyle). Layoutsjekken hopper over dem."""
        for m in mobs:
            m.campus_ignore_layout = True  # type: ignore[attr-defined]

    # --- Giac: tall og regnesteg ---------------------------------------------------------------------------------
    def _defs(self) -> list[tuple[str, str]]:
        return [(r.navn, r.giac) for r in self.brief.regning]

    def regn(self, navn: str) -> Any:
        """Tall (float) eller liste (list[float]) fra briefens `regning`, regnet av Giac."""
        if self._values is None:
            self._values = cas.evaluate(self._defs())
        if navn not in self._values:
            raise KeyError(f"'{navn}' finnes ikke i briefens regning. Gyldige: {sorted(self._values)}")
        return self._values[navn].tall

    def cas(self, giac: str) -> cas.Value:
        """Regn ut et Giac-uttrykk (kan bruke navn fra briefens regning). .eksakt er Giacs svar, .tall er desimalt."""
        return cas.evaluate([*self._defs(), ("svar_", giac)])["svar_"]

    def steg(
        self,
        tex: str | None = None,
        *,
        giac: str,
        kjede: str = "hoved",
        ny: bool = False,
        grunn: str | None = None,
        toleranse: float = 0.0,
        **kwargs: Any,
    ) -> MathTex:
        """Et regnesteg som Giac kontrollerer mot forrige steg i samme kjede. Gir en MathTex.

        tex: det som vises (med {{ }} for TransformMatchingTex). Uten tex lages LaTeX av Giac.
        giac: samme steg som Giac-uttrykk: 'x^2+6*x+5=0', '(x+3)^2=4', 'x=-1 or x=-5', 'limit(...,h,0)'.
        ny=True starter en ny kjede. grunn="..." for bevisste brudd (kvadrering, innsetting, avrunding).
        """
        defs = self._defs()
        if tex is None:
            tex = cas.tex_from_giac(giac, defs)
        prev = None if ny else self._chains.get(kjede)
        self._chains[kjede] = giac
        if self._check_dir is not None:
            self._check_step(tex, giac, prev, kjede, grunn, toleranse, defs)
        return MathTex(tex, **kwargs)

    def _check_step(
        self,
        tex: str,
        giac: str,
        prev: str | None,
        kjede: str,
        grunn: str | None,
        tol: float,
        defs: list[tuple[str, str]],
    ) -> None:
        if prev is None:
            claim = None if grunn else cas.check_claim(giac, defs, tol=tol)
            if claim is not None:
                res, status = claim, claim.status
            else:
                res = cas.StepCheck("ok", "første steg i kjeden") if not grunn else cas.StepCheck("unntak", grunn)
                status = "start"
        elif grunn:
            res, status = cas.StepCheck("unntak", grunn), "unntak"
        else:
            res = cas.compare(prev, giac, defs, tol=tol)
            status = res.status
        entry = {"beat": self._beat, "kjede": kjede, "fra": prev, "til": giac, "status": status, "detalj": res.detail}
        self._cas_log.append(entry)
        self._cas_pending.append(entry)  # får beatet der steget faktisk vises (neste animasjon)
        where = f"{prev}  →  {giac}"
        if status == "feil":
            self._pending.append(
                Issue(
                    "feil",
                    "cas_steg",
                    f"Giac: steget stemmer ikke: {where}: {res.detail}",
                    self._play_no + 1,
                    self._beat,
                    float(self.time),
                )
            )
        elif status == "uavklart":
            self._pending.append(
                Issue(
                    "advarsel",
                    "cas_uavklart",
                    f"Giac kan ikke avgjøre {where}: {res.detail}",
                    self._play_no + 1,
                    self._beat,
                    float(self.time),
                )
            )
        names = {n for n, _ in defs}
        # Tall sammenlignes ikke når Giac regner om uttrykket (diff, integrate, limit ...): da viser bildet svaret.
        plain = not _TRANSFORMS.search(giac)
        if plain and not any(re.search(rf"\b{re.escape(n)}\b", giac) for n in names):
            shown, computed = cas.numbers_in_tex(tex), cas.numbers_in_giac(giac)
            if computed - shown:
                self._pending.append(
                    Issue(
                        "advarsel",
                        "cas_tall_ulik",
                        f"tall i bildet ({_nums(shown)}) ulik Giac-steget ({_nums(computed)}): {giac}",
                        self._play_no + 1,
                        self._beat,
                        float(self.time),
                    )
                )

    # --- sjekk -------------------------------------------------------------------------------------------------
    def play(self, *args: Any, **kwargs: Any) -> None:
        bare_vent = all(isinstance(a, Wait) for a in args)
        super().play(*args, **kwargs)
        self._play_no += 1
        if not bare_vent:
            for e in self._cas_pending:
                e["beat"] = self._beat
            self._cas_pending = []
        if self._check_dir is None:
            return
        if bare_vent:
            self._sjekk_tekstfarger()  # objekter lagt til med self.add() vises også når scenen bare holder
            # Under ren venting endres ingenting, så ingen ny layoutsjekk eller nytt bilde. (Et bilde fanget under
            # wait tegnet gjennomsiktige flater dobbelt i kontaktarket; funnet av en videoagent 2026-11-24.)
            return
        self._sjekk_tekstfarger()
        for i in self._pending:
            i.beat, i.play, i.t = self._beat, self._play_no, float(self.time)
        self._issues.extend(self._pending)
        self._pending = []
        self._issues.extend(
            check_state(
                list(self.mobjects),
                caption=self._caption,
                title=self._title,
                play=self._play_no,
                beat=self._beat,
                t=float(self.time),
            )
        )
        png = self._check_dir / "frames" / f"play-{self._play_no:03d}.png"
        self.renderer.update_frame(self)  # siste bilde etter at animasjonen er ferdig (ikke midt i en fade)
        Image.fromarray(self.renderer.get_frame()).save(png)
        self._frames.append((self._play_no, self._beat, float(self.time), png))

    def _sjekk_tekstfarger(self) -> None:
        if not self._farger_igjen:
            return
        synlige = set()
        for rot in self.mobjects:
            if rot is self._caption or rot is self._title:
                continue
            for delobjekt in rot.family_members_with_points():
                if not isinstance(delobjekt, VMobject):
                    continue
                if delobjekt.get_fill_opacity() > 0:
                    synlige.add(delobjekt.get_fill_color().to_hex().lower())
                if delobjekt.get_stroke_opacity() > 0 and delobjekt.get_stroke_width() > 0:
                    synlige.add(delobjekt.get_stroke_color().to_hex().lower())
        self._farger_igjen = {r for r in self._farger_igjen if _TEKSTROLLER[r].lower() not in synlige}

    def _skriv_tidsrapport(self, sti: Path) -> None:
        """Tidene fra denne renderen (kapitler og tekstbiter), i hundredeler. Appen leser dem, så undertekster,
        kapitler og klippgrenser følger mp4-en som spilles. Rapporten fra `check` er -ql og har andre tider (T14)."""
        self._slutt_tekst()
        rapport = {
            "scene": type(self).__name__,
            "kvalitet": f"{config.pixel_height}p{config.frame_rate:g}",
            "varighet_s": round(float(self.time), 2),
            "beats": {k: [round(v[0], 2), round(v[1], 2)] for k, v in self._beat_times.items()},
            "tekster": self._tekster,
        }
        sti.parent.mkdir(parents=True, exist_ok=True)
        sti.write_text(json.dumps(rapport, ensure_ascii=False, indent=2), "utf-8")

    def tear_down(self) -> None:
        super().tear_down()
        if self._rapport_sti is not None:
            self._skriv_tidsrapport(self._rapport_sti)
        if self._check_dir is None:
            return
        from .contact import build_sheets

        issues = dedupe(self._issues + self._pending)
        expected = [b.id for b in self.brief.beats]
        for bid in expected:
            if bid not in self._beats_seen:
                issues.append(Issue("feil", "beat_mangler", f"beat '{bid}' fra briefen brukes ikke", 0, None, 0.0))
        seen_in_brief = [b for b in self._beats_seen if b in expected]
        if seen_in_brief != [b for b in expected if b in seen_in_brief]:
            issues.append(
                Issue(
                    "advarsel",
                    "beat_rekkefolge",
                    "beats kommer i annen rekkefølge enn i briefen",
                    0,
                    None,
                    0.0,
                )
            )
        if self.time > self.brief.maks_varighet_s:
            issues.append(
                Issue(
                    "advarsel",
                    "for_lang",
                    f"videoen er {self.time:.0f} s, briefen sier maks {self.brief.maks_varighet_s} s",
                    0,
                    None,
                    float(self.time),
                )
            )
        sheets = build_sheets(self._frames, issues, self._check_dir)
        report = {
            "scene": type(self).__name__,
            "varighet_s": round(float(self.time), 2),
            "animasjoner": self._play_no,
            "beats": {k: [round(v[0], 2), round(v[1], 2)] for k, v in self._beat_times.items()},
            "tekster": self._tekster,
            "kontaktark": [str(p) for p in sheets],
            "funn": [i.to_dict() for i in issues],
            "cas": {
                "verdier": len(self._values or {}),
                "steg": {
                    k: sum(1 for e in self._cas_log if e["status"] == k)
                    for k in ("start", "ok", "feil", "uavklart", "unntak")
                },
                "logg": self._cas_log,
            },
        }
        (self._check_dir / "rapport.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
