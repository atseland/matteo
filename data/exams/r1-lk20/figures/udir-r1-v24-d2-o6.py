"""Eksamen R1 våren 2024, Del 2 Oppgave 6: grafen til f(x) = -x^2 + 4 med innskrevet rektangel ABCD."""

from motorer.figurmotor.scene import Scene

X_B = 1.6  # x-coordinate of B and C in the original drawing


def figure() -> Scene:
    yc = -(X_B**2) + 4
    scene = Scene(width=6.0, height=4.7)
    ax = scene.axes(x=(-0.12, 2.5), y=(-0.2, 4.35), ticks=1.0, aspect="auto", arrows="both", axis_width=1.0)
    ax.function("-x**2 + 4", domain=(0, 2), color="blue", width=2.2)
    ax.text(1.02, 3.4, "$f(x)$", size=15, color="blue")
    red = "NEGATIVE"
    ax.polyline([(0, 0), (X_B, 0), (X_B, yc), (0, yc)], color=red, width=2.0, style="dashed", closed=True)
    for label, (x, y) in {"A": (0, 0), "B": (X_B, 0), "C": (X_B, yc), "D": (0, yc)}.items():
        ax.text(x, y, label, pos="ne", size=15, color=red, italic=True)
    return scene
