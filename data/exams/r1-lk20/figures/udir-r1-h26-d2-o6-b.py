"""Eksamen R1 høsten 2026, Del 2 Oppgave 6: Figur 2, six ovals under x and six under y, no arrows (witch left out)."""

from motorer.figurmotor.scene import Scene

# Coordinates are page pixels of the original (130 dpi) relative to the crop origin; y is flipped.
OX, OY, H = 120, 780, 420

LEFT = [  # (center x, center y, width, height, label)
    (297, 867, 130, 84, "64"), (180, 929, 92, 68, "$e^2$"), (351, 968, 104, 80, "4"),
    (195, 1037, 130, 84, "128"), (382, 1083, 104, 72, "$a$"), (269, 1151, 130, 84, "256"),
]
RIGHT = [
    (772, 866, 108, 80, "$b$"), (888, 900, 100, 66, "3"), (719, 974, 100, 74, "7"),
    (891, 1012, 104, 84, "6"), (759, 1073, 114, 72, "4"), (884, 1136, 104, 74, "2"),
]


def p(x: float, y: float) -> tuple[float, float]:
    return x - OX, H - (y - OY)


def figure() -> Scene:
    scene = Scene(width=6.0, height=6.0 * H / 840)
    ax = scene.drawing(x=(0, 840), y=(0, H))
    for cx, cy, w, h, label in [*LEFT, *RIGHT]:
        c = p(cx, cy)
        ax.ellipse(c, w, h, edge="#4a3aa8", width=1.4)
        ax.text(*c, label, size=12)
    ax.text(*p(240, 792), "$x$", size=12)
    ax.text(*p(760, 792), "$y$", size=12)
    ax.text(*p(675, 1151), "Figur 2", size=12)
    return scene
