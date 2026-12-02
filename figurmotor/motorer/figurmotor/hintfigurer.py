"""Hintfigurene i oppgavesamlingen til 5.3: én fast figur per deloppgave, som eleven åpner med «Vis hint».

Figurene viser bare tallene i oppgaven, aldri svaret eller et mellomsvar (ADR-034). Fargelagt og skravert betyr to
ulike ting, så figuren kan leses uten å skille farger. Fargene kommer fra ``palett/palett.json``. Figurene og
hint-knappen er eierens valg 2026-11-26 (F1–F9 i chat; i 5d valgte Claude den spredte varianten).

Byggesteget (ADR-032) skriver SVG-ene til appen, der de ligger i git, så ingen Python kjører mens demoen går::

    cd figurmotor
    uv run python -m motorer.figurmotor.hintfigurer ../demo-brok/app/src/oppgaver/hint

Alt-tekstene står i appen (``src/oppgaver/hint.ts``). Endres en figur her, endres alt-teksten der.
"""

import json
import math
import random
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Final

import matplotlib
from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.patches import Circle, Rectangle, Wedge

from motorer.figurmotor.tegning import _INNSTILLINGER, lagre

_PALETT: Final = json.loads(
    (Path(__file__).resolve().parents[3] / "palett" / "palett.json").read_text(encoding="utf-8")
)
TEKST: Final = _PALETT["TEXT"]
FYLL: Final = _PALETT["SECONDARY"]
ANNEN: Final = _PALETT["FOCUS"]
DEMPET: Final = _PALETT["MUTED"]
APPELSIN: Final = "#f6d9b8"
STREK: Final = 1.8
_STIL: Final = _INNSTILLINGER | {"svg.hashsalt": "hintfigur", "hatch.color": "white", "hatch.linewidth": 1.4}


def _ny(bredde: float, hoyde: float) -> tuple[Figure, Axes]:
    figur = Figure(figsize=(bredde, hoyde), dpi=72, facecolor="white")
    FigureCanvasAgg(figur)
    akse = figur.add_axes((0, 0, 1, 1))
    akse.set_aspect("equal")
    akse.axis("off")
    return figur, akse


def _rute(a: Axes, x: float, y: float, b: float, h: float, fyll: str = "white", skravert: bool = False, lw: float = STREK) -> None:
    a.add_patch(
        Rectangle((x, y), b, h, facecolor=fyll, edgecolor=TEKST, lw=lw, hatch="//" if skravert else None, joinstyle="round")
    )


def _tekst(a: Axes, x: float, y: float, s: str, **kw: object) -> None:
    a.text(x, y, s, **({"ha": "center", "va": "center", "fontsize": 11, "color": TEKST} | kw))


def _stolpe(a: Axes, x: float, y: float, deler: int, farget: set[int], b: float = 9.0, fyll: str = FYLL, skravert: bool = False) -> None:
    w = b / deler
    for i in range(deler):
        med = i in farget
        _rute(a, x + i * w, y, w, 1, fyll if med else "white", skravert and med)


def _ramme(a: Axes, x: tuple[float, float], y: tuple[float, float]) -> None:
    a.set_xlim(*x)
    a.set_ylim(*y)


def _3c(a: Axes) -> None:
    for k in range(3):
        _stolpe(a, k * 3.3, 0, 5, set(range(5)), b=3.0)
        _tekst(a, k * 3.3 + 1.5, -0.45, "1 hel")
    _ramme(a, (-0.2, 9.9), (-0.9, 1.2))


def _4a(a: Axes) -> None:
    _stolpe(a, 0, 0, 9, {0, 1, 2})
    _tekst(a, 4.5, -0.45, "3 av 9 like store deler er fargelagt")
    _ramme(a, (-0.2, 9.2), (-0.85, 1.15))


def _5a(a: Axes) -> None:
    r = 1.0
    for i in range(3):
        v = 90 - 120 * i
        a.add_patch(Wedge((0, 0), r, v - 120, v, facecolor=APPELSIN, edgecolor=TEKST, lw=2.6))
        m = math.radians(v - 60)
        a.plot([0, r * math.cos(m)], [0, r * math.sin(m)], color=TEKST, lw=1.4, ls=(0, (4, 3)))
    _ramme(a, (-1.1, 1.1), (-1.1, 1.1))


def _5c(a: Axes) -> None:
    for i in range(6):
        ung = i < 3
        x = i * 1.5 + (0 if ung else 0.3)
        a.add_patch(Circle((x + 0.6, 0.6), 0.42 if ung else 0.6, facecolor=FYLL if ung else "white", edgecolor=TEKST, lw=STREK))
    _tekst(a, 2.1, -0.35, "unge")
    _tekst(a, 6.9, -0.35, "gamle")
    _ramme(a, (-0.2, 9.4), (-0.7, 1.35))


def _5d(a: Axes) -> None:
    valgt = set(random.Random(53).sample(range(28), 7))
    for i in range(28):
        rad, kol = divmod(i, 7)
        a.add_patch(Circle((kol, 3 - rad), 0.36, facecolor=FYLL if i in valgt else "white", edgecolor=TEKST, lw=1.5))
    _tekst(a, 3, -0.95, "fylt: bruker gummihansker", fontsize=10)
    _ramme(a, (-0.6, 6.6), (-1.35, 3.55))


def _12a(a: Axes) -> None:
    w = 1.8
    for i in range(5):
        dag1 = i < 2
        _rute(a, i * w, 0, w, 1, FYLL if dag1 else ANNEN, skravert=not dag1)
    _tekst(a, w, 1.4, "Dag 1: 50 m")
    _tekst(a, 3.5 * w, 1.4, "Dag 2: 75 m")
    a.annotate("", (0, -0.35), (w, -0.35), arrowprops={"arrowstyle": "<->", "color": TEKST, "lw": 1.2})
    _tekst(a, w / 2, -0.7, "25 m")
    _ramme(a, (-0.2, 9.2), (-1.0, 1.75))


def _12b(a: Axes) -> None:
    w = 1.1
    _rute(a, 0, 1.2, w, 0.6, FYLL)
    _tekst(a, w + 0.2, 1.5, "i virkeligheten: 12 cm", ha="left")
    for i in range(8):
        _rute(a, i * w, 0, w, 0.6, FYLL if i == 0 else "white")
    _tekst(a, 4 * w, -0.4, "gjennom kikkerten: åtte ganger så lang")
    _ramme(a, (-0.2, 9.0), (-0.75, 2.0))


def _17a(a: Axes) -> None:
    w = 0.52
    for i in range(17):
        frukt = i < 6
        _rute(a, i * w, 0, w, 0.8, ANNEN if frukt else FYLL, skravert=frukt, lw=1.4)
    _tekst(a, 3 * w, 1.15, "6 liker frukt")
    _tekst(a, 11.5 * w, 1.15, "resten liker korn")
    _tekst(a, 8.5 * w, -0.4, "17 rotter i låven. Noen år senere: 136 rotter, samme andeler", fontsize=10, color=DEMPET)
    _ramme(a, (-0.2, 9.1), (-0.75, 1.45))


def _17b(a: Axes) -> None:
    _stolpe(a, 0, 0, 12, set(range(5)), fyll=ANNEN, skravert=True)
    _tekst(a, 5 * 9 / 24, 1.35, "gule: 5/12")
    _tekst(a, 9 * 8.5 / 12, 1.35, "rosa")
    _tekst(a, 4.5, -0.45, "én bukett med 24 roser · 64 buketter solgt", fontsize=10, color=DEMPET)
    _ramme(a, (-0.2, 9.2), (-0.85, 1.7))


#: Deloppgaven, størrelsen i tommer og tegningen.
FIGURER: Final[dict[str, tuple[tuple[float, float], Callable[[Axes], None]]]] = {
    "3c": ((6.0, 1.6), _3c),
    "4a": ((5.5, 1.3), _4a),
    "5a": ((2.6, 2.6), _5a),
    "5c": ((5.5, 1.7), _5c),
    "5d": ((4.2, 2.6), _5d),
    "12a": ((6.2, 2.0), _12a),
    "12b": ((6.2, 1.9), _12b),
    "17a": ((6.2, 1.8), _17a),
    "17b": ((6.2, 1.8), _17b),
}


def tegn(del_id: str) -> str:
    """SVG-en til hintfiguren for deloppgaven. Samme deloppgave gir samme SVG."""
    (bredde, hoyde), tegning = FIGURER[del_id]
    with matplotlib.rc_context(_STIL):
        figur, akse = _ny(bredde, hoyde)
        tegning(akse)
        svg, _ = lagre(figur, med_png=False)
    return svg


def main(ut: Path) -> None:
    ut.mkdir(parents=True, exist_ok=True)
    for del_id in FIGURER:
        (ut / f"5.3-{del_id}.svg").write_text(tegn(del_id), encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
