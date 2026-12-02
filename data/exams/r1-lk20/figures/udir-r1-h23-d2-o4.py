"""Eksamen R1 høsten 2023, Del 2 Oppgave 4: kasse uten lokk (rett prisme med kvadratisk grunnflate), ingen mål."""

from motorer.figurmotor.scene import Projection, Scene

EDGE = "PRIMARY"
SIDE = 1.0
HEIGHT = 0.95


def figure() -> Scene:
    # Perspective, as in the original drawing (vertical edges lean slightly).
    proj = Projection(azimuth=-38, elevation=23, distance=3.0, target=(0.5, 0.5, 0.45))
    scene = Scene(width=5.2, height=4.6)
    ax = scene.drawing(x=(-0.75, 1.05), y=(-0.35, 1.5))
    a, h = SIDE, HEIGHT
    f, r, b, l = (0, 0), (a, 0), (a, a), (0, a)

    def p(c: tuple[float, float], z: float) -> tuple[float, float]:
        return proj.p(c[0], c[1], z)

    # Fills: opening (lighter) and the two visible walls.
    ax.polygon([p(f, h), p(r, h), p(b, h), p(l, h)], fill="#c3c8e8", alpha=1.0, edge=None)
    ax.polygon([p(f, 0), p(l, 0), p(l, h), p(f, h)], fill="#8d9ad6", alpha=1.0, edge=None)
    ax.polygon([p(f, 0), p(r, 0), p(r, h), p(f, h)], fill="#8d9ad6", alpha=1.0, edge=None)
    # Hidden edges: bottom back edges and the back vertical below the front rim.
    ax.polyline([p(l, 0), p(b, 0), p(r, 0)], color=EDGE, style="dashed", width=1.6)
    # The back vertical is visible through the opening down to the front rim, then dashed.
    xt = p(b, h)[0]
    (x1, y1), (x2, y2) = p(f, h), p(r, h)
    ycross = y1 + (y2 - y1) * (xt - x1) / (x2 - x1)
    ax.segment(p(b, h), (xt, ycross), color=EDGE, width=1.6)
    ax.segment((xt, ycross), p(b, 0), color=EDGE, style="dashed", width=1.6)
    # Visible edges.
    ax.polyline([p(l, h), p(f, h), p(r, h), p(b, h)], color=EDGE, width=1.8, closed=True)
    ax.polyline([p(l, 0), p(f, 0), p(r, 0)], color=EDGE, width=1.8)
    for c in (l, f, r):
        ax.segment(p(c, 0), p(c, h), color=EDGE, width=1.8)
    return scene
