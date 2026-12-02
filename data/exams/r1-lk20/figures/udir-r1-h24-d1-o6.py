"""Eksamen R1 høsten 2024, Del 1 Oppgave 6: graphs of f (parabola), g (line) and h (cubic) in one coordinate system."""

from motorer.figurmotor.scene import Scene

BLUE, ORANGE, RED = "#2f4fb0", "#f08a24", "#e8202a"


def figure() -> Scene:
    scene = Scene(width=6.0, height=4.8)
    ax = scene.axes(x=(-3.3, 8.6), y=(-3.5, 8.7), ticks=([-2, 2, 4, 6, 8], [-2, 2, 4, 6, 8]), grid=2, axis_width=1.0)
    ax.function("-x*(x-6)/4", domain=(-3.3 + 1.25, 7.9), color=ORANGE, width=2.2)
    ax.function("x/2 + 2", domain=(-3.3, 8.6), color=BLUE, width=2.2)
    ax.function("-0.2*x**2*(x-4) + 4", domain=(-2.12, 5.3), color=RED, width=2.2)
    ax.text(-2.1, 1.35, "$g$", color=BLUE, size=14, italic=True)
    ax.text(-1.5, -2.0, "$f$", color=ORANGE, size=14, italic=True)
    ax.text(-1.9, 5.1, "$h$", color=RED, size=14, italic=True)
    return scene
