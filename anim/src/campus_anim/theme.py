"""Stil: farger med pedagogisk rolle, layoutsoner, norsk typografi og tallformat."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from manim import (
    DOWN,
    LEFT,
    ORIGIN,
    RIGHT,
    UP,
    AnnularSector,
    Annulus,
    Circumscribe,
    DecimalNumber,
    Dot,
    Flash,
    Indicate,
    MathTex,
    Mobject,
    Rectangle,
    SingleStringMathTex,
    Tex,
    TexTemplate,
    VMobject,
    config,
)

# --- Farger: bruk rollen, ikke fargen. Samme rolle = samme farge i alle videoer. -----------------------------
# Verdiene står i palett/palett.json i repoet, felles for videoene, figurmotoren og demoene. Hvit bakgrunn er brukerens
# beslutning (25.11.2026). Fargene er foreslått av Claude og godkjent av brukeren (25.11.2026), sjekket med
# palett/sjekk.py: tekstfargene har kontrast >= 4,5
# mot hvit (også FOCUS, mørknet 25.11.2026 fordi den brukes til tekst i nesten alle videoene), og par som står sammen
# skilles også ved fargeblindhet så godt det går. Svakest: FOCUS/MONEY og PRIMARY/SECONDARY (protan, ΔE ca. 5). Farge
# er derfor aldri eneste koding: bruk også +/−, piler, etiketter eller form, og gi fokus også form (ramme, pil).
# OPERATION er brukerens rolle (G16): operasjonen vi gjør, ikke tallene vi regner med.
PALETT = json.loads((Path(__file__).resolve().parents[3] / "palett" / "palett.json").read_text(encoding="utf-8"))
BG: str = PALETT["BG"]
TEXT: str = PALETT["TEXT"]
PRIMARY: str = PALETT["PRIMARY"]  # hovedobjektet: funksjonen, figuren, datasettet
FOCUS: str = PALETT["FOCUS"]  # det som endres eller som eleven skal se på nå
RESULT: str = PALETT["RESULT"]  # svar, konklusjon, tangent, det vi fant
SECONDARY: str = PALETT["SECONDARY"]  # objekt nummer to
POSITIVE: str = PALETT["POSITIVE"]  # økning, inntekt, positivt fortegn
NEGATIVE: str = PALETT["NEGATIVE"]  # nedgang, kostnad, negativt fortegn, feil
MONEY: str = PALETT["MONEY"]  # kroner, renter
MUTED: str = PALETT["MUTED"]  # hjelpelinjer, akser, ting i bakgrunnen
OPERATION: str = PALETT["OPERATION"]  # operasjonen vi gjør (·3 over og under brøkstreken, :4)

# --- Layoutsoner (Manim-enheter, bildet er 14,22 x 8) ----------------------------------------------------------
FRAME_W: float = float(config.frame_width)
FRAME_H: float = float(config.frame_height)


@dataclass(frozen=True)
class Zone:
    name: str
    x0: float
    x1: float
    y0: float
    y1: float

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.y1 - self.y0

    @property
    def center(self) -> np.ndarray:
        return np.array([(self.x0 + self.x1) / 2, (self.y0 + self.y1) / 2, 0.0])

    @property
    def top(self) -> np.ndarray:
        return np.array([(self.x0 + self.x1) / 2, self.y1, 0.0])

    @property
    def left(self) -> np.ndarray:
        return np.array([self.x0, (self.y0 + self.y1) / 2, 0.0])

    def place(self, mob: Mobject, *, buff: float = 0.1, align: str = "center") -> Mobject:
        """Skaler ned (aldri opp) så mob passer i sonen, og plasser den. align: center, top, left, top_left."""
        max_w, max_h = self.width - 2 * buff, self.height - 2 * buff
        if mob.width > max_w:
            mob.scale_to_fit_width(max_w)
        if mob.height > max_h:
            mob.scale_to_fit_height(max_h)
        mob.move_to(self.center)
        if "top" in align:
            mob.align_to(np.array([0, self.y1 - buff, 0]), UP)
        if "left" in align:
            mob.align_to(np.array([self.x0 + buff, 0, 0]), LEFT)
        if "right" in align:
            mob.align_to(np.array([self.x1 - buff, 0, 0]), RIGHT)
        if "bottom" in align:
            mob.align_to(np.array([0, self.y0 + buff, 0]), DOWN)
        return mob


_M = 0.25  # marg mot bildekanten
FRAME = Zone("FRAME", -FRAME_W / 2, FRAME_W / 2, -FRAME_H / 2, FRAME_H / 2)
SAFE = Zone("SAFE", FRAME.x0 + _M, FRAME.x1 - _M, FRAME.y0 + _M, FRAME.y1 - _M)
TITLE = Zone("TITLE", SAFE.x0, SAFE.x1, 3.15, SAFE.y1)
CAPTION = Zone("CAPTION", SAFE.x0 + 0.3, SAFE.x1 - 0.3, SAFE.y0, -2.8)
STAGE = Zone("STAGE", SAFE.x0, SAFE.x1, -2.65, 3.05)
LEFT_ZONE = Zone("LEFT", SAFE.x0, -0.15, STAGE.y0, STAGE.y1)
RIGHT_ZONE = Zone("RIGHT", 0.15, SAFE.x1, STAGE.y0, STAGE.y1)

# --- Norsk LaTeX ---------------------------------------------------------------------------------------------
NB_TEMPLATE = TexTemplate(
    preamble=r"""
\usepackage[norsk]{babel}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{amsmath}
\usepackage{amssymb}
\usepackage{icomma}
\usepackage{xcolor}
"""
)


def apply_defaults() -> None:
    config.background_color = BG
    patch_decimal_number()
    patch_tex_rules()
    # Manim tegner hvitt når ingen farge er gitt. Det var usynlig på den hvite bakgrunnen (likhetstegn og plusstegn
    # i formler forsvant), så standardfargen er TEXT for alt som ellers ville blitt hvitt.
    for cls in (VMobject, Rectangle, Dot, AnnularSector, Annulus):
        cls.set_default(color=TEXT)
    # Uthevingene blinker gult som standard (ca. 1:1 på hvit). Sjekken ser bare sluttbildet, så den fanger dem ikke.
    for anim in (Indicate, Flash, Circumscribe):
        anim.set_default(color=FOCUS)
    for cls in (SingleStringMathTex, MathTex, Tex):
        cls.set_default(tex_template=NB_TEMPLATE)


# --- Tall på norsk: desimalkomma og mellomrom som tusenskille -----------------------------------------------
def nb(x: float, decimals: int = 0, *, group: bool = True) -> str:
    """Tall som LaTeX-streng på norsk: nb(12500.5, 2) -> '12\\,500{,}50'. Bruk inni MathTex."""
    s = f"{x:,.{decimals}f}" if group else f"{x:.{decimals}f}"
    s = s.replace(",", "\x00").replace(".", "{,}").replace("\x00", r"\,")
    return s


def nb_text(x: float, decimals: int = 0) -> str:
    """Tall som ren tekst på norsk (til Tex i tekstmodus eller filnavn): 12 500,50."""
    return f"{x:,.{decimals}f}".replace(",", " ").replace(".", ",")


_orig_num_string = DecimalNumber._get_num_string
_orig_set_submobjects = DecimalNumber._set_submobjects_from_number


def _nb_num_string(self: DecimalNumber, number: float | complex) -> str:
    """'1,234.5' -> '1234,5' og husk hvor tusenskillene sto (mellomrommet legges inn etter oppbygging)."""
    raw = _orig_num_string(self, number)
    out, gaps = [], []
    for ch in raw:
        if ch == ",":
            gaps.append(len(out))
        else:
            out.append("," if ch == "." else ch)
    self._nb_gaps = gaps  # type: ignore[attr-defined]
    return "".join(out)


def _nb_set_submobjects(self: DecimalNumber, number: float) -> None:
    _orig_set_submobjects(self, number)
    gaps: list[int] = getattr(self, "_nb_gaps", [])
    if gaps and self.submobjects:
        gap = 0.45 * max(sm.width for sm in self.submobjects[: len(self.submobjects)])
        for idx in gaps:
            for sm in self.submobjects[idx:]:
                sm.shift(RIGHT * gap)
        self.move_to(ORIGIN)


def patch_decimal_number() -> None:
    """Gjør alle DecimalNumber norske: desimalkomma og mellomrom som tusenskille (1 234,50).
    Gjelder også aksetall og BarChart-etiketter. Låst til ManimCE 0.22.1 (testet i tests/)."""
    DecimalNumber._get_num_string = _nb_num_string  # type: ignore[method-assign]
    DecimalNumber._set_submobjects_from_number = _nb_set_submobjects  # type: ignore[method-assign]


# --- Synlige streker i formler ----------------------------------------------------------------------------
# Brøkstreker, rotstreker og overstreker kommer fra LaTeX som fylte rektangler uten kant, ca. 0,02 enheter
# høye. Det er under én piksel i 480p og forsvinner lett. Kanten i samme farge gjør dem omtrent dobbelt så
# tykke, i alle videoer og på alle kvaliteter. Funnet 25.11.2026 da videoene fikk hvit bakgrunn.
REGEL_KANT = 1.5

_orig_tex_init = SingleStringMathTex.__init__


def _tex_init_med_kant(self: SingleStringMathTex, *args: Any, **kwargs: Any) -> None:
    _orig_tex_init(self, *args, **kwargs)
    for sm in self.family_members_with_points():
        if isinstance(sm, Rectangle) and sm.get_stroke_width() == 0:
            sm.set_stroke(color=sm.get_fill_color(), width=REGEL_KANT, opacity=sm.get_fill_opacity())


def patch_tex_rules() -> None:
    SingleStringMathTex.__init__ = _tex_init_med_kant  # type: ignore[method-assign]


NbDecimal = DecimalNumber  # bakoverkompatibelt navn; DecimalNumber er norsk etter patch_decimal_number()
