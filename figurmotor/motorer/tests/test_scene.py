"""Composite figures (scene.py): every drawing method renders, output is clean and deterministic."""

import numpy as np
import pytest

from motorer.figurmotor.scene import Projection, Scene, color, decimal_comma, evaluate


def _everything() -> Scene:
    scene = Scene.grid(1, 3, panel_width=3.0, panel_height=2.6)

    graph = scene.axes(x=(-3, 3), y=(-3, 3), panel=0, ticks=1.0, grid=1.0, grid_style="dashed")
    graph.function("1/x", domain=(-3, 3), breaks=[0], color="blue", label="$f$")
    graph.function("ln(x)", domain=(0.05, 3), color="green")
    graph.function("x^2/4 - 1", domain=(-2, 2), ends=("closed", "open"), color="red")
    graph.fill_between("exp(-x)", (0, 1), fill="PRIMARY")
    graph.point(1, 1, "P")
    graph.line((0, -1), (1, 0), style="dashed")
    graph.title("A")

    geometry = scene.drawing(x=(0, 4), y=(0, 3), panel=1)
    geometry.polygon([(0.2, 0.2), (3.5, 0.5), (1.5, 2.6)], fill="SECONDARY", hatch="//")
    geometry.segment((0.2, 0.2), (3.5, 0.5), arrow="end", label="$\\vec{a}$", color="PRIMARY")
    geometry.right_angle((0.2, 0.2), (3.5, 0.5), (0.2, 2.0))
    geometry.angle_arc((3.5, 0.5), (1.5, 2.6), (0.2, 0.2), label="$v$")
    geometry.ellipse((2, 1.5), 1.2, 0.6, edge="TEXT", fill="lightgray", alpha=0.5)
    geometry.rect(2.5, 2.0, 1.2, 0.8, rounded=0.15)
    geometry.text(2, 2.8, "tekst", pos="c")
    geometry.parametric("cos(t)/4 + 3", "sin(t)/4 + 1", t=(0, 6.3), fill="FOCUS", alpha=0.3)
    geometry.raw(lambda ax: ax.plot([0, 1], [0, 0], color=color("MUTED")))

    solid = scene.drawing(x=(-1.5, 1.5), y=(-0.8, 1.4), panel=2)
    proj = Projection(azimuth=25, elevation=18)
    solid.polyline(proj.circle((0, 0, 0), 1.0, theta=(180, 360)), style="solid")
    solid.polyline(proj.circle((0, 0, 0), 1.0, theta=(0, 180)), style="dashed")
    solid.polyline(proj.circle((0, 0, 0), 1.0, normal="y", theta=(0, 180)))
    solid.segment(proj.p(0, 0, 0), proj.p(0, 0, 1), style="dashed")
    return scene


def test_every_method_renders_clean_svg() -> None:
    svg, png = _everything().render()
    assert svg.startswith("<?xml") or svg.startswith("<svg")
    assert "<script" not in svg and "<metadata" not in svg and "DOCTYPE" not in svg
    assert png[:8] == b"\x89PNG\r\n\x1a\n"


def test_same_scene_gives_same_svg() -> None:
    assert _everything().render()[0] == _everything().render()[0]


def test_expressions() -> None:
    xs = np.array([-1.0, 0.0, 1.0, 100.0])
    assert np.isnan(evaluate("ln(x)", "x", xs)[0])  # undefined becomes NaN
    assert evaluate("lg(x)", "x", xs)[3] == pytest.approx(2.0)
    assert evaluate("x^2", "x", xs)[0] == pytest.approx(1.0)
    with pytest.raises(ValueError):
        evaluate("__import__('os')", "x", xs)


def test_colors_and_numbers() -> None:
    assert color("PRIMARY") == "#1b5cab"
    assert color("blue") == "#1f5fbf"
    with pytest.raises(ValueError):
        color("chartreuse")
    assert decimal_comma(2.5) == "2,5"
    assert decimal_comma(-2) == "−2"


def test_end_markers_braces_and_piecewise() -> None:
    scene = Scene.grid(1, 2, panel_width=3.0, panel_height=2.8, title_space=0.15)
    ax = scene.axes(x=(-6, 5), y=(-2, 4), panel=0, aspect="auto", grid=1.0, arrows="both", axis_width=1.0)
    ax.segment((-5, 3), (-2, 2), color="red", width=2.2, ends=("bracket", "chevron"))
    ax.function("2 - (x - 4)**2 / 12", domain=(-2, 4), color="red", width=2.2, ends=("bracket", "bracket"))
    ax.function("where(x < 0, -x, x**2)", domain=(-1, 1), ends=("arrow", "open"))
    ax.title("h")
    cases = scene.drawing(x=(0, 4), y=(0, 3), panel=1)
    cases.brace((0.5, 0.3), (0.5, 2.7), side="left", label="$f(x)$")
    svg, _ = scene.render()
    assert "<script" not in svg
    assert evaluate("where(x < 0, -x, x**2)", "x", np.array([-2.0, 3.0])).tolist() == [2.0, 9.0]
