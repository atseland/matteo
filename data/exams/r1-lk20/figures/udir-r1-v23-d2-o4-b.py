"""Eksamen R1 våren 2023, Del 2 Oppgave 4: graph of g on a unit grid."""

from motorer.figurmotor.scene import Scene


def figure() -> Scene:
    scene = Scene(width=4.3, height=3.6)
    ax = scene.axes(x=(-6, 6), y=(-1, 7), aspect="auto", ticks=([-4, -2, 2, 4], [1, 2, 3, 4, 5, 6]), grid=1, tick_size=11)
    ax.rect(-6, -1, 12, 8, edge="lightgray", width=0.8)
    ax.function("3.5 + 0.7917*x - 0.0104*x**3", domain=(-4, 4), color="#a0482f", width=2.0, ends=("bracket", "bracket"))
    ax.text(-4, 1.2, "$g$", pos="n", size=13)
    return scene
