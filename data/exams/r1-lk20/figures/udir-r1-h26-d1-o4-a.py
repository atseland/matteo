"""Eksamen R1 høsten 2026, Del 1 Oppgave 4: the three graphs of f, g and h (no scale on the axes)."""

import numpy as np

from motorer.figurmotor.scene import Scene

X, Y = (-1.45, 1.2), (-1.3, 1.28)


def figure() -> Scene:
    scene = Scene.grid(1, 3, panel_width=2.75, panel_height=2.6)
    # f: downward parabola through the origin, second zero left of it
    ax = scene.axes(x=X, y=Y, panel=0, aspect="auto", numbers=False)
    ax.function("-3.9*x*(x+0.98)", color="red", width=2.0)
    ax.text(-1.08, 0.78, "$f$", color="red", size=13, italic=True)
    # g: zero to the left, local maximum, double zero (minimum) at the origin, steep convex rise.
    # g is the antiderivative of Graf 8's polynomial (udir-r1-h26-d1-o4-b), so g' is exactly
    # Graf 8 and the matching works as in the original. The window gives the original's
    # proportions: max at 0,75 of the way to the left zero, right end about 1,35 times the max.
    ax = scene.axes(x=(-1.03, 0.77), y=(-0.33, 0.335), panel=1, aspect="auto", numbers=False)
    ax.function("1.1692*x**5 + 0.02475*x**4 - 0.58233*x**3 + 0.456*x**2", color="red", width=2.0)
    ax.text(-0.45, 0.24, "$g$", color="red", size=13, italic=True)
    # h: asymptotes x = 0 and y = 0, branches in quadrants 2 and 4
    ax = scene.axes(x=(-1.47, 1.18), y=Y, panel=2, aspect="auto", numbers=False)
    ax.function(lambda x: np.where(x < 0, 0.023 / np.abs(x) ** 1.6, -0.06 / x), breaks=(0,), color="red", width=2.0)
    ax.text(-0.55, 0.78, "$h$", color="red", size=13, italic=True)
    return scene
