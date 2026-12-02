"""Eksamen R1 høsten 2026, Del 1 Oppgave 4: the eight candidate graphs, Graf 1 to Graf 8 (no scale)."""

import numpy as np

from motorer.figurmotor.scene import Scene

XL, XR = (-1.1, 0.9), (-1.08, 0.92)
Y = (-0.95, 0.96)
BLUE = "#5b7fa3"


def figure() -> Scene:
    scene = Scene.grid(2, 4, panel_width=2.2, panel_height=2.4, title_space=0.18)

    def panel(i: int, title: str, x: tuple[float, float] = XL):
        ax = scene.axes(x=x, y=Y, panel=i, aspect="auto", numbers=False)
        ax.title(title, size=12)
        return ax

    ax = panel(0, "Graf 1")  # vertical asymptote x = 0, horizontal y = 0; quadrants 3 and 1
    ax.function(lambda x: np.where(x < 0, -0.02 / np.abs(x) ** 1.6, 0.05 / x), breaks=(0,), color=BLUE, width=1.8)
    ax = panel(1, "Graf 2")  # minimum left of the y-axis, maximum (touching the x-axis) at the origin
    ax.function("-2.36*x**2*(x+0.95)*exp(-1.33*x)", color=BLUE, width=1.8)
    ax = panel(2, "Graf 3", XR)  # steep increasing line
    ax.function("4.3*(x+0.38)", color=BLUE, width=1.8)
    ax = panel(3, "Graf 4")  # sharp downward cusp at x = 0, flattening towards the x-axis
    ax.function(lambda x: -0.4 + 0.42 * np.abs(x) ** 0.12, color=BLUE, width=1.8)
    ax = panel(4, "Graf 5", XR)  # upward parabola through the origin, minimum left of the y-axis
    ax.function("4.25*x*(x+0.8)", color=BLUE, width=1.8)
    ax = panel(5, "Graf 6", XR)  # steep decreasing line
    ax.function("-4.3*(x+0.37)", color=BLUE, width=1.8)
    ax = panel(6, "Graf 7", XR)  # both branches above the x-axis
    ax.function("0.016/x**2", breaks=(0,), color=BLUE, width=1.8)
    ax = panel(7, "Graf 8")  # minimum, through the origin, flattening, then steep rise
    ax.function("5.846*x**4 + 0.099*x**3 - 1.747*x**2 + 0.912*x", color=BLUE, width=1.8)
    return scene
