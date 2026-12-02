"""Brøkfigurer til demo-brok: sirkel i like biter, utrulling av sirkelen til tallinje, tallinje med merker, rektangel
for brøker med ulik nevner (5.6) og overskriften for delmål i oppgavevideoene (demo-brok/oppgavevideoer.md).

Felles for hovedvideoen 5.3 og oppgavevideoene, så samme figur ser lik ut overalt (brukerens beslutning 2026-11-24:
figurene lages som felles hjelpere). Bitene telles med klokka fra kl. 12, og klippet for utrullingen er i kl. 12.

Utrullingen er testet 2026-11-24 (forslag fra Claude): sirkelen ruller av mot høyre under tallinja som tape fra en
rull, og legger igjen omkretsen som linjestykket 0-1. Omkretsen er lik linjas lengde (r = L/2π), så ingenting
skaleres.
"""

from __future__ import annotations

import numpy as np
from manim import (
    DOWN,
    PI,
    TAU,
    UP,
    Arc,
    Circle,
    DashedVMobject,
    Line,
    MathTex,
    Polygon,
    Rectangle,
    Sector,
    Tex,
    ValueTracker,
    VGroup,
    VMobject,
    always_redraw,
)

from .theme import BG, FOCUS, MUTED, PRIMARY, STAGE, TEXT

FILL = 1.0  # fyll for fargede biter (helt dekkende på hvit bakgrunn, så hvite tall i bitene får nok kontrast)
KANT = 3.0  # strek for omrisset
STREK = 2.5  # delestreker og merker
BUE = 9.0  # den markerte kanten (FOCUS)
MERKE = 0.16  # halv lengde på et merke på tallinja


def vinkel(n: int, i: float) -> float:
    """Vinkel (radianer, mot klokka fra x-aksen) for delestrek nr. i av n, talt med klokka fra kl. 12."""
    return PI / 2 - TAU * i / n


def punkt(center: np.ndarray, r: float, n: int, i: float) -> np.ndarray:
    a = vinkel(n, i)
    return np.array(center) + r * np.array([np.cos(a), np.sin(a), 0.0])


def omriss(center: np.ndarray, r: float) -> Circle:
    return Circle(radius=r, color=TEXT, stroke_width=KANT).move_to(center)


def delestreker(center: np.ndarray, r: float, n: int, hvilke: list[int] | None = None) -> VGroup:
    """Streker fra sentrum til kanten for bitene i n like deler (alle, eller bare indeksene i hvilke)."""
    idx = range(n) if hvilke is None else hvilke
    return VGroup(*[Line(center, punkt(center, r, n, i), color=TEXT, stroke_width=STREK) for i in idx])


def bit(center: np.ndarray, r: float, n: int, i0: float, i1: float, color=PRIMARY, opacity: float = FILL) -> Sector:
    """Fylt sektor fra delestrek i0 til i1 (med klokka) i en sirkel delt i n."""
    s = Sector(radius=r, angle=-TAU * (i1 - i0) / n, start_angle=vinkel(n, i0), fill_color=color,
               fill_opacity=opacity, stroke_width=0)
    s.shift(np.array(center))
    return s


def ramme(center: np.ndarray, r: float, n: int, i0: float, i1: float, color, dashed: bool = False,
          inset: float = 0.88, width: float = 5.0) -> VMobject:
    """Omriss av sektoren i0..i1, litt krympet mot sitt eget tyngdepunkt så den synes over strekene."""
    s = Sector(radius=r, angle=-TAU * (i1 - i0) / n, start_angle=vinkel(n, i0), fill_opacity=0,
               stroke_color=color, stroke_width=width)
    s.shift(np.array(center))
    s.scale(inset, about_point=s.get_center_of_mass())
    return DashedVMobject(s, num_dashes=24, color=color) if dashed else s


def bue(center: np.ndarray, r: float, n: int, i0: float, i1: float, color=FOCUS, width: float = BUE) -> Arc:
    """Kanten (buen) på bitene i0..i1."""
    return Arc(radius=r, start_angle=vinkel(n, i0), angle=-TAU * (i1 - i0) / n, arc_center=np.array(center),
               color=color, stroke_width=width)


def rull_ut(tr: ValueTracker, x0: float, y: float, length: float, n: int, k: int,
            bue_farge=FOCUS, fyll: bool = True) -> VMobject:
    """Sirkel delt i n med k fargede biter som ruller av under tallinja y fra x0, mens tr går fra 0 til
    length + 1. Ved tr = 0 er det en hel sirkel med toppunkt i (x0, y); ved tr = length + 1 er det tallinja
    0-1 med merker (som tallinje(...)). Den fargede buen legges ned først, og fyllet tømmes i takt med den."""
    r = length / TAU

    def build() -> VGroup:
        s_star = tr.get_value()
        c = np.array([x0 + s_star, y - r, 0.0])

        def pt(s: float) -> np.ndarray:
            if s <= s_star or s_star >= length:
                return np.array([x0 + s, y, 0.0])
            phi = (s - s_star) / r
            return c + r * np.array([np.sin(phi), np.cos(phi), 0.0])

        def gjennom(s0: float, s1: float, m: int) -> list[np.ndarray]:
            ss = np.linspace(s0, s1, m)
            if s0 < s_star < s1:
                ss = np.union1d(ss, [s_star])
            return [pt(s) for s in ss]

        sf = k * length / n
        g = VGroup()
        if fyll and s_star < sf:
            g.add(Polygon(c, *gjennom(max(s_star, 0.0), sf, 61), stroke_width=0, fill_color=PRIMARY,
                          fill_opacity=FILL))
        g.add(VMobject(color=TEXT, stroke_width=KANT).set_points_as_corners(gjennom(0, length, 241)))
        for i in range(n + 1):
            s = i * length / n
            p = pt(s)
            if s <= s_star + 1e-9 and (i > 0 or s_star > 1e-6):
                u = max(0.0, 1.0 - (s_star - s))  # radien krymper til et merke over 1 enhet etter at den er lagt ned
                u = u * u * (3 - 2 * u)
                inn, ut = u * r + (1 - u) * MERKE, (1 - u) * MERKE
                g.add(Line(p + UP * ut, p + DOWN * inn, color=TEXT, stroke_width=STREK))
            elif i < n:
                g.add(Line(p, c, color=TEXT, stroke_width=STREK))
        if sf > 0:
            g.add(VMobject(color=bue_farge, stroke_width=BUE).set_points_as_corners(gjennom(0, sf, 121)))
        return g

    return always_redraw(build)


def merker(x0: float, y: float, length: float, n: int, color=TEXT, width: float = STREK, h: float = MERKE,
           hvilke: list[int] | None = None) -> VGroup:
    idx = range(n + 1) if hvilke is None else hvilke
    xs = [x0 + i * length / n for i in idx]
    return VGroup(*[Line(np.array([x, y - h, 0]), np.array([x, y + h, 0]), color=color, stroke_width=width)
                    for x in xs])


def tallinje(x0: float, y: float, length: float, n: int, k: int, color=FOCUS) -> VGroup:
    """Tallinja 0-1 delt i n med de k første delene farget: [linje, merker, farget del]. Ser ut som rull_ut
    når den er ferdig rullet."""
    linje = Line(np.array([x0, y, 0]), np.array([x0 + length, y, 0]), color=TEXT, stroke_width=KANT)
    farget = Line(np.array([x0, y, 0]), np.array([x0 + k * length / n, y, 0]), color=color, stroke_width=BUE)
    return VGroup(linje, merker(x0, y, length, n), farget)


# --- Oppgavevideoene ----------------------------------------------------------------------------------------------
def overskrift(tekst: str, font_size: int = 34) -> Tex:
    """Delmålet som overskrift øverst til venstre på scenen, f.eks. r"Steg 1 av 3: \\textbf{Finn en fellesnevner}"."""
    return STAGE.place(Tex(tekst, font_size=font_size, color=TEXT), align="top_left", buff=0.0)


class Rekt:
    """Rektangelet fra hovedvideoen gangemetoden (5.6): én hel, brøkene ligger ved siden av hverandre fra venstre.
    Posisjoner gis som brøkdel f av det hele (0 til 1)."""

    def __init__(self, x0: float = -6.1, y0: float = -0.35, w: float = 5.6, h: float = 1.8) -> None:
        self.x0, self.y0, self.w, self.h = x0, y0, w, h

    def x(self, f: float) -> float:
        return self.x0 + f * self.w

    def midt(self, f0: float, f1: float) -> np.ndarray:
        return np.array([(self.x(f0) + self.x(f1)) / 2, self.y0 + self.h / 2, 0.0])

    def omriss(self) -> Rectangle:
        return Rectangle(width=self.w, height=self.h, color=TEXT, stroke_width=KANT).move_to(self.midt(0, 1))

    def felt(self, f0: float, f1: float, color, opacity: float = FILL) -> Rectangle:
        return Rectangle(width=(f1 - f0) * self.w, height=self.h, fill_color=color, fill_opacity=opacity,
                         stroke_width=0).move_to(self.midt(f0, f1))

    def strek(self, f: float, color=TEXT, width: float = STREK) -> Line:
        return Line([self.x(f), self.y0, 0], [self.x(f), self.y0 + self.h, 0], color=color, stroke_width=width)

    def over(self, m, f0: float, f1: float, buff: float = 0.55):
        """Etikett over bitene f0..f1."""
        return m.move_to([(self.x(f0) + self.x(f1)) / 2, self.y0 + self.h + buff, 0])

    def under(self, m, buff: float = 0.85):
        """Midt under rektangelet (f.eks. fellesnevneren)."""
        return m.move_to([self.x(0.5), self.y0 - buff, 0])

    def tall_i(self, i: int, f0: float, f1: float, font_size: int = 40) -> MathTex:
        """Tellenummer midt i en bit (mørk skrift på farget fyll)."""
        return MathTex(str(i), font_size=font_size, color=BG).move_to(self.midt(f0, f1))

    def ramme(self, f0: float, f1: float, color=MUTED) -> DashedVMobject:
        r = Rectangle(width=(f1 - f0) * self.w - 0.12, height=self.h - 0.12, stroke_color=color, stroke_width=4)
        return DashedVMobject(r.move_to(self.midt(f0, f1)), num_dashes=28)
