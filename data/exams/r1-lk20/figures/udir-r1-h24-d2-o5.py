"""Eksamen R1 høsten 2024, Del 2 Oppgave 5: three separate graphs f, g and h (inverse function task)."""

from motorer.figurmotor.scene import Scene

BLUE = "#2f4fb0"
H_A = 0.968  # h(x) = H_A*x^3 + H_C*x + 5: extremes near (-0.8, 6) and (0.8, 4), h(+-2) = 9 and 1
H_C = -1.873


def figure() -> Scene:
    scene = Scene.grid(1, 3, panel_width=3.3, panel_height=2.9)
    ax = scene.axes(x=(0, 2.6), y=(0, 7.6), panel=0, aspect="auto", grid=1,
                    ticks=([0.5, 1, 1.5, 2, 2.5], [1, 2, 3, 4, 5, 6, 7]))
    ax.function("3 + x**2", domain=(0, 2), color=BLUE, width=2.0, ends=("bracket", "chevron"))
    ax.text(2, 7, "$f$", pos="se", color=BLUE, size=13, italic=True)

    ax = scene.axes(x=(-2.7, 2.8), y=(-3.5, 2.6), panel=1, aspect="auto", grid=1,
                    ticks=([-2, -1, 1, 2], [-3, -2, -1, 1, 2]))
    ax.segment((-2, -3), (1, 0), color=BLUE, width=2.0, ends=("chevron", "chevron"))
    ax.segment((1, 2), (2, 0), color=BLUE, width=2.0, ends=("bracket", "bracket"))
    ax.text(1, 0, "$g$", pos="nw", color=BLUE, size=13, italic=True)

    ax = scene.axes(x=(-2.7, 2.7), y=(0, 9.7), panel=2, aspect="auto", grid=1,
                    ticks=([-2, -1, 1, 2], [1, 2, 3, 4, 5, 6, 7, 8, 9]))
    ax.function(f"{H_A}*x**3 + {H_C}*x + 5", domain=(-2, 2), color=BLUE, width=2.0, ends=("bracket", "chevron"))
    ax.text(2, 9, "$h$", pos="nw", color=BLUE, size=13, italic=True)
    return scene
