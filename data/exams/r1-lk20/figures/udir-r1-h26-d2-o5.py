"""Eksamen R1 høsten 2026, Del 2 Oppgave 5: f(x) = 3e^(-3x/4) with a tangent at (a, f(a)) and triangle OAB."""

import math

from motorer.figurmotor.scene import Scene

A_X = 0.66  # position of the tangent point in the original drawing (the task uses a general a)


def figure() -> Scene:
    f = lambda x: 3 * math.exp(-0.75 * x)  # noqa: E731
    fa, slope = f(A_X), -0.75 * f(A_X)
    b = fa - slope * A_X  # B = (0, b)
    a = A_X - fa / slope  # A = (a, 0)
    tan = lambda x: fa + slope * (x - A_X)  # noqa: E731
    scene = Scene(width=5.6, height=3.7)
    ax = scene.axes(x=(-0.68, 3.1), y=(-0.4, 4.5), aspect="auto", numbers=False, origin="O",
                    arrows=True)
    ax.function("3*exp(-3*x/4)", domain=(-0.68, 3.07), color="#7fbf9c", width=2.0)
    ax.segment((-0.68, tan(-0.68)), (0, b), color="black", width=1.2, style="dashed")
    ax.segment((a, 0), (a + 0.3, tan(a + 0.3)), color="black", width=1.2, style="dashed")
    ax.segment((0, b), (a, 0), color="black", width=1.6)
    ax.segment((0, 0), (a, 0), color="black", width=1.6)
    ax.segment((0, 0), (0, b), color="black", width=1.6)
    ax.point(A_X, fa, size=3, label="$(a,\\ f(a))$", pos="ne", label_size=13, italic=False)
    ax.text(0, b, "$B$", pos="w", size=13)
    ax.text(a, 0, "$A$", pos="s", size=13)
    return scene
