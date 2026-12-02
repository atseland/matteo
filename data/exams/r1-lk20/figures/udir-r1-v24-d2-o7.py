"""Eksamen R1 våren 2024, Del 2 Oppgave 7: halvkule med radius r og innskrevet pyramide med rektangulær grunnflate."""

import math

from motorer.figurmotor.scene import Projection, Scene

CORNER_ANGLES = (16.0, 105.0, 196.0, 285.0)  # degrees, around the base circle (r = 1)


def figure() -> Scene:
    proj = Projection(azimuth=0, elevation=20)
    scene = Scene(width=7.0, height=4.7)
    ax = scene.drawing(x=(-1.05, 1.05), y=(-0.4, 1.0))

    # Light gray hemisphere surface: dome silhouette plus the front half of the flat base.
    dome = [(math.cos(t), math.sin(t)) for t in (math.pi * i / 200 for i in range(201))]
    base_front = proj.circle((0, 0, 0), 1.0, theta=(180, 360))
    ax.polygon([*dome, *base_front], fill="#d9d9d9", alpha=0.55, edge=None)
    ax.polyline(proj.circle((0, 0, 0), 1.0), style="dashed", width=1.0)  # base rim
    ax.polyline(proj.circle((0, 0, 0), 1.0, normal="y", theta=(90, 180)), style="dashed", width=1.0)

    corners = [(math.cos(math.radians(t)), math.sin(math.radians(t)), 0.0) for t in CORNER_ANGLES]
    apex = (0.0, 0.0, 1.0)
    pts = [proj.p(*c) for c in corners]
    top = proj.p(*apex)
    ax.polyline(pts, closed=True, width=1.4)
    for p in pts:
        ax.segment(top, p, width=1.4)

    # Right-angle marks at the base corners.
    for i, c in enumerate(corners):
        n1, n2 = corners[i - 1], corners[(i + 1) % 4]
        marks = []
        for n in (n1, n2):
            d = [n[k] - c[k] for k in range(3)]
            length = math.hypot(*d)
            marks.append(tuple(c[k] + 0.06 * d[k] / length for k in range(3)))
        far = tuple(marks[0][k] + marks[1][k] - c[k] for k in range(3))
        ax.polyline([proj.p(*marks[0]), proj.p(*far), proj.p(*marks[1])], width=1.0)

    # Dashed height and dashed radius to a corner.
    ax.segment(proj.p(0, 0, 0), top, style="dashed", width=1.2)
    ax.segment(proj.p(0, 0, 0), pts[0], style="dashed", width=1.2)
    mid = ((pts[0][0]) / 2, pts[0][1] / 2)
    ax.text(mid[0], mid[1], "$r$", pos="n", size=13, italic=True)
    return scene
