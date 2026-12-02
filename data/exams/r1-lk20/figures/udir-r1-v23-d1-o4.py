"""Eksamen R1 våren 2023, Del 1 Oppgave 4: graph of f(x) = (x^2 - 9)^4 with the rectangle R."""

from motorer.figurmotor.scene import Scene

T = 0.7  # value of t in the original drawing


def figure() -> Scene:
    f = lambda x: (x**2 - 9) ** 4  # noqa: E731
    ft = f(T)
    scene = Scene(width=4.0, height=3.4)
    ax = scene.axes(x=(-0.1, 3.4), y=(-250, 7600), aspect="auto", numbers=False)
    ax.polygon([(0, 0), (T, 0), (T, ft), (0, ft)], fill="#7fbaa0", alpha=1.0, edge="black", width=1.2)
    ax.function("(x**2 - 9)**4", domain=(0, 3), color="#a0482f", width=2.0)
    for p in [(0, 0), (T, 0), (T, ft), (0, ft)]:
        ax.point(*p, size=3.5, color="#3f5a85")
    ax.text(T, 0, "$t$", pos="s", size=15)
    return scene
