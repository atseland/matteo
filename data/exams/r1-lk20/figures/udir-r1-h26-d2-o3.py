"""Eksamen R1 høsten 2026, Del 2 Oppgave 3: points A, B, C with the vectors a (A to B) and b (A to C)."""

from motorer.figurmotor.scene import Scene


def figure() -> Scene:
    scene = Scene(width=3.9, height=3.3)
    ax = scene.drawing(x=(-0.5, 3.4), y=(-0.5, 3.0))
    a_pt, b_pt, c_pt = (0.0, 0.0), (2.73, 1.30), (0.91, 2.87)
    ax.segment(a_pt, b_pt, arrow="end", width=1.6, label="$\\vec{a}$", label_side="right", label_at=0.58)
    ax.segment(a_pt, c_pt, arrow="end", width=1.6, label="$\\vec{b}$", label_side="left", label_at=0.52)
    ax.point(*a_pt, "A", pos="sw", size=3.5)
    ax.point(*b_pt, "B", pos="e", size=3.5)
    ax.point(*c_pt, "C", pos="nw", size=3.5)
    return scene
