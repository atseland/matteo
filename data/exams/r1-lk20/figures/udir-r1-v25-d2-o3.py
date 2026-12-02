"""Eksamen R1 våren 2025, Del 2 Oppgave 3: piecewise definition of f whose middle expression is covered by an ink blot."""



from motorer.figurmotor.scene import Scene


def _blot(a) -> None:
    from matplotlib.patches import Ellipse

    # (cx, cy, width, height) of overlapping ellipses that form one irregular blot, plus droplets
    parts = [
        (4.3, 2.25, 3.6, 1.0), (3.2, 2.2, 1.8, 1.25), (5.3, 2.5, 1.8, 1.3), (4.6, 1.8, 1.4, 1.2),
        (2.9, 2.55, 0.9, 0.7), (5.9, 2.9, 0.55, 0.7), (3.8, 2.95, 1.1, 0.7), (4.5, 2.9, 0.7, 0.8),
        (2.6, 1.8, 0.9, 0.6), (3.5, 1.6, 0.5, 0.9), (5.0, 1.5, 0.4, 0.7), (5.6, 2.0, 0.9, 0.7),
        (2.55, 2.9, 0.6, 0.35), (6.05, 2.45, 0.35, 0.4),
        (3.7, 3.55, 0.22, 0.28), (5.7, 3.1, 0.25, 0.3),
    ]
    for cx, cy, w, h in parts:
        a.add_patch(Ellipse((cx, 2.3 + (cy - 2.3) * 0.6), w * 0.95, h * 0.6, color="black", lw=0, zorder=30))


def figure() -> Scene:
    scene = Scene(width=5.4, height=2.5)
    ax = scene.drawing(x=(0, 10), y=(0, 4.67))
    ax.text(0.2, 2.3, "$f(x)\\,=$", pos="e", size=15)
    ax.brace((2.4, 4.35), (2.4, 0.2), side="right", depth=9)
    ax.text(2.7, 3.98, "$-9x-15$", pos="e", size=15)
    ax.text(5.95, 3.98, ",   $x\\leq -2$", pos="e", size=15)
    ax.text(5.95, 2.5, ",   $-2<x<1$", pos="e", size=15)
    ax.text(2.7, 0.75, "$\\frac{x^2}{2}-x-\\frac{7}{2}$", pos="e", size=15)
    ax.text(5.95, 0.75, ",   $x\\geq 1$", pos="e", size=15)
    ax.raw(_blot)
    return scene
