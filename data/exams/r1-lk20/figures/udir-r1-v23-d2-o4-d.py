"""Eksamen R1 våren 2023, Del 2 Oppgave 4: graph of k on a unit grid."""

from motorer.figurmotor.scene import Scene


def figure() -> Scene:
    scene = Scene(width=4.3, height=3.6)
    ax = scene.axes(x=(-6, 6), y=(-2, 4), aspect="auto", ticks=([-4, -2, 2, 4], [-1, 1, 2, 3]), grid=1, tick_size=11)
    ax.rect(-6, -2, 12, 6, edge="lightgray", width=0.8)
    ax.function("3 - sqrt(2*x + 8)", domain=(-4, 4), samples=2000, color="#a0482f", width=2.0, ends=("bracket", "chevron"))
    ax.text(-4.2, 2.6, "$k$", pos="w", size=13)
    return scene
