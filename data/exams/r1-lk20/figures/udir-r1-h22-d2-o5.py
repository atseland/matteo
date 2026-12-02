"""Eksamen R1 høsten 2022, Del 2 Oppgave 5: tangent to f(x) = 1 - x^2 and the triangle OAB."""

from motorer.figurmotor.scene import Scene

A_X = 0.4  # x-coordinate of P in the original drawing (the task uses a general a)


def figure() -> Scene:
    fa, slope = 1 - A_X**2, -2 * A_X
    b = fa - slope * A_X  # tangent meets the y-axis in B = (0, b)
    a = -b / slope  # and the x-axis in A = (a, 0)
    scene = Scene(width=5.6, height=3.6)
    ax = scene.axes(x=(-0.15, 1.6), y=(-0.1, 1.3), numbers=False, origin="O")
    ax.polygon([(0, 0), (a, 0), (0, b)], fill="#c5d9e8", alpha=1.0, edge=None)
    ax.function("1 - x**2", domain=(0, 1), color="black", width=2.2)
    ax.segment((0, b), (a, 0), color="OPERATION", width=2.2)
    ax.point(0, b, "B", pos="w")
    ax.point(A_X, fa, "P", pos="ne")
    ax.point(a, 0, "A", pos="s")
    return scene
