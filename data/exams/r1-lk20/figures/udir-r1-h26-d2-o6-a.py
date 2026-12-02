"""Eksamen R1 høsten 2026, Del 2 Oppgave 6: Figur 1, ovals under x and y with arrows 9 to 2 and 3 to 27 (witch left out)."""

from motorer.figurmotor.scene import Scene

# Coordinates are page pixels of the original (130 dpi) relative to the crop origin; y is flipped.
OX, OY, H = 120, 330, 310


def p(x: float, y: float) -> tuple[float, float]:
    return x - OX, H - (y - OY)


def figure() -> Scene:
    scene = Scene(width=6.0, height=6.0 * H / 780)
    ax = scene.drawing(x=(0, 780), y=(0, H))
    for (cx, cy, w, h), label in [
        ((240, 416, 130, 85), "9"), ((768, 416, 130, 85), "2"),
        ((208, 537, 130, 85), "27"), ((819, 537, 130, 85), "3"),
    ]:
        c = p(cx, cy)
        ax.ellipse(c, w, h, edge="#4a3aa8", width=1.4)
        ax.text(*c, label, size=12)
    ax.text(*p(240, 347), "$x$", size=12)
    ax.text(*p(760, 347), "$y$", size=12)
    ax.segment(p(315, 403), p(678, 421), arrow="end", color="blue", width=1.0)
    ax.segment(p(735, 556), p(288, 533), arrow="end", color="blue", width=1.0)
    ax.text(*p(683, 626), "Figur 1", size=12)
    return scene
