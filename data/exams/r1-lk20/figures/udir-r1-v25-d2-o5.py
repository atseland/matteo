"""Eksamen R1 våren 2025, Del 2 Oppgave 5: f(x) = ln x with the tangent through A touching at B and the shaded triangle ABC."""

import math

from motorer.figurmotor.scene import Scene

GREEN, INK = "#8fd9a8", "#3a3a3a"


def figure() -> Scene:
    scene = Scene(width=5.6, height=3.0)
    ax = scene.axes(x=(-1.05, 7.7), y=(-1.2, 3.9), numbers=False, ticks=None, labels=("$x$", "$y$"), axis_color="#555555", axis_width=0.9)
    a, b = (0.0, 0.0), (math.e, 1.0)
    c = ((math.e + 1) / 2, (math.e + 1) / 2)
    # Fill only: the edges are the lines below, so the dashed y = x stays visible along AC.
    ax.polygon([a, b, c], fill="#dcd9f2", alpha=1.0, edge=None)
    ax.function("ln(x)", domain=(0.19, 7.5), color=GREEN, width=3.0)
    ax.line(a, b, color=INK, width=1.1)
    ax.line(a, c, color=INK, width=1.1, style="dashed")
    ax.line(c, b, color=INK, width=1.1)
    ax.right_angle(c, a, b, size=0.17, color=INK, width=1.0)
    ax.point(*a, "A", pos="nw", size=3, label_size=13)
    ax.point(*b, "B", pos="ne", size=3, label_size=13)
    ax.point(*c, "C", pos="nw", size=3, label_size=13)
    ax.text(5.4, 1.25, "$f$", color=GREEN, size=13, italic=True)
    return scene
