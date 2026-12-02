"""Eksamen R1 høsten 2023, Del 2 Oppgave 5: ishockeybane (60 m x 30 m) i et koordinatsystem med origo midt på banen."""

from motorer.figurmotor.scene import Scene

RED = "NEGATIVE"


def figure() -> Scene:
    scene = Scene(width=7.2, height=4.05)
    ax = scene.drawing(x=(-33, 44), y=(-24.5, 18.5))
    ax.rect(-30, -15, 60, 30, rounded=4.5, edge="PRIMARY", width=4)
    # Red lines near each short wall, each with a small half circle at the x-axis.
    for x, theta in ((-25, (-90, 90)), (25, (90, 270))):
        ax.segment((x, -15), (x, 15), color=RED, width=1.6)
        ax.arc((x, 0), 6, 6, theta, color=RED, width=1.6)
    ax.circle((0, 0), 3, edge="PRIMARY", width=1.6)
    # Coordinate axes.
    ax.segment((-32.1, 0), (32.1, 0), arrow="end", width=1.2)
    ax.segment((0, -17), (0, 17.2), arrow="end", width=1.2)
    ax.text(32.5, -1.0, "$x$", pos="se", size=14)
    ax.text(-0.5, 17.6, "$y$", pos="w", size=14)
    # Dimension lines drawn outside the rink.
    ax.segment((-30, -22.6), (30, -22.6), width=1.4)
    ax.segment((-30, -21.6), (-30, -23.6), width=1.4)
    ax.segment((30, -21.6), (30, -23.6), width=1.4)
    ax.text(0, -22.6, "60 m", size=15, box=True)
    ax.segment((40, -15), (40, 15), width=1.4)
    ax.segment((39, -15), (41, -15), width=1.4)
    ax.segment((39, 15), (41, 15), width=1.4)
    ax.text(40, 0, "30 m", size=15, box=True)
    return scene
