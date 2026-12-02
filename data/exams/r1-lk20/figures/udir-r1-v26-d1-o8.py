"""Eksamen R1 våren 2026, Del 1 Oppgave 8: triangle OAB with P on OA and R on OB (both two thirds out)."""

from motorer.figurmotor.scene import Scene

# Pixel-like coordinates read from the original (y up).
O, A, B = (435.0, -855.0), (641.0, -764.0), (553.0, -580.0)


def _at(p: tuple[float, float], q: tuple[float, float], t: float) -> tuple[float, float]:
    return (p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]))


def figure() -> Scene:
    scene = Scene(width=3.6, height=3.9)
    ax = scene.drawing(x=(390, 720), y=(-900, -520))
    ax.polyline([O, A, B], closed=True, width=1.8)
    ax.point(*O, "O", pos="sw", size=0.1)
    ax.point(*A, "A", pos="e", size=0.1)
    ax.point(*B, "B", pos="n", size=0.1)
    ax.point(*_at(O, A, 2 / 3), "P", pos="se")
    ax.point(*_at(O, B, 2 / 3), "R", pos="w")
    return scene
