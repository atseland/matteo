"""Eksamen R1 høsten 2024, Del 2 Oppgave 4: graph of f(x) = log_5(x) on a coordinate system with fine grid."""

from motorer.figurmotor.scene import Scene


def figure() -> Scene:
    scene = Scene(width=6.0, height=4.7)
    ax = scene.axes(x=(-0.5, 33.5), y=(-1.6, 3.5), aspect="auto", labels=("$x$", "$f(x)$"),
                    ticks=([5, 10, 15, 20, 25, 30], [-1, 1, 2, 3]), grid=(5, 1), minor_grid=(1, 0.2), axis_width=1.0)
    ax.function("ln(x)/ln(5)", domain=(0.17, 32.6), color="#e8202a", width=2.4)
    return scene
