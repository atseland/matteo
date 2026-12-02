"""Eksamen R1 våren 2026, Del 2 Oppgave 3: f(x) = 100*0,8^x with rectangle ABCD, A on the graph, B and C at x = 5."""

from motorer.figurmotor.scene import Scene

A_X = 1.8  # x-coordinate of A in the original drawing (the task uses a general a)


def figure() -> Scene:
    fa = 100 * 0.8**A_X
    scene = Scene(width=5.4, height=6.0)
    ax = scene.axes(x=(-2.85, 10.8), y=(-18, 226), aspect="auto", numbers=False, labels=("x", "y"))
    ax.rect(A_X, fa, 5 - A_X, 200 - fa, fill="#e6f4ea", alpha=1.0, edge="black", width=2.0)
    ax.function("100*0.8^x", domain=(-2.85, 10.4), color="green", width=2.4)
    for p, q in (((0, fa), (A_X, fa)), ((0, 200), (A_X, 200)), ((A_X, 0), (A_X, fa)), ((5, 0), (5, fa))):
        ax.segment(p, q, style="dashed", width=1.6)
    ax.text(-0.3, 200, "200", pos="w", size=12)
    ax.text(-0.3, fa, "$f(a)$", pos="w", size=12)
    ax.text(A_X, 0, "$a$", pos="s", size=12)
    ax.text(5, 0, "5", pos="s", size=12)
    ax.text(A_X, 200, "D", pos="nw", size=13, italic=True)
    ax.text(5, 200, "C", pos="ne", size=13, italic=True)
    ax.text(A_X, fa, "A", pos="sw", size=13, italic=True)
    ax.text(5, fa, "B", pos="se", size=13, italic=True)
    return scene
