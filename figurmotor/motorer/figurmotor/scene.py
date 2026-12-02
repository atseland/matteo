r"""Composite figures ("scenes") for reproducing textbook and exam figures from code.

The graph (``tegning.py``) and plane-figure (``planfigur.py``) engines are strict by design: they
generate figures for new tasks, so numbers must be exact, grids are required and there are no
fills, arrows or 3D. Existing figures (exam graphs without numbers on the axes, a tangent with a
shaded triangle, vectors, a hemisphere with a pyramid) need a freer layer. This module is that
layer. It reuses the engine's style (``_INNSTILLINGER``: text as paths, DejaVu Sans), the palette
and the SVG clean-up in ``tegning.lagre``, so all figures look like one family.

A figure is described in Python::

    from motorer.figurmotor.scene import Scene

    def figure() -> Scene:
        scene = Scene(width=5.0, height=3.2)
        ax = scene.axes(x=(-0.4, 5.0), y=(-0.4, 3.0), numbers=False, origin="O")
        ax.polygon([(0, 0), (4.4, 0), (0, 2.6)], fill="PRIMARY", alpha=0.25, edge=None)
        ax.function("2.1 - 0.35*x**2", domain=(0, 2.45))
        ax.segment((0, 2.6), (4.4, 0), color="OPERATION")
        ax.point(1.0, 2.0, "P")
        return scene

and rendered with ``python -m motorer.figurmotor.render_scene spec.py``.

Conventions
-----------
- Coordinates are in data units of the panel. ``aspect="equal"`` (default) keeps circles round.
- Colors: a palette name (``TEXT``, ``PRIMARY``, ``SECONDARY``, ``RESULT``, ``FOCUS``,
  ``OPERATION``, ``NEGATIVE``, ``POSITIVE``, ``MUTED``), one of the graph engine's function colors
  (``blue``, ``red``, ``green``, ``purple``), ``black``, ``gray``, ``lightgray``, or any hex code.
- Labels use matplotlib mathtext: ``"$\\vec{a}$"``, ``"$f$"``. Numbers on axes get a decimal comma.
- Expressions are strings in ``x`` (or ``t`` for parametric curves) using ``sin cos tan exp ln lg
  log sqrt abs pi e``; ``^`` means power. A Python callable works too.
- Output is deterministic: the same scene gives the same SVG.
"""

from __future__ import annotations

import base64
import json
import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Literal

import matplotlib
import numpy as np
from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.patches import Arc, Ellipse, FancyArrowPatch, FancyBboxPatch, Polygon

from motorer.figurmotor.tegning import _INNSTILLINGER, lagre

_PALETTE: Final[dict[str, str]] = {
    k: v
    for k, v in json.loads(
        (Path(__file__).resolve().parents[3] / "palett" / "palett.json").read_text(encoding="utf-8")
    ).items()
    if not k.startswith("_")
}
_NAMED: Final[dict[str, str]] = {
    "blue": "#1f5fbf",
    "red": "#c62828",
    "green": "#2e7d32",
    "purple": "#7b1fa2",
    "black": "#000000",
    "gray": "#667085",
    "lightgray": "#c8c8c8",
    "white": "#ffffff",
}
_STYLE: Final = _INNSTILLINGER | {"svg.hashsalt": "figurmotor-scene"}
_DASHES: Final = {"solid": "-", "dashed": (0, (5, 3)), "dotted": (0, (1.2, 2.4)), "dashdot": (0, (6, 2, 1.5, 2))}

Point = tuple[float, float]
LineStyle = Literal["solid", "dashed", "dotted", "dashdot"]
Placement = Literal["n", "ne", "e", "se", "s", "sw", "w", "nw", "c"]
Expr = str | Callable[[np.ndarray], np.ndarray]
EndKind = Literal["bracket", "chevron", "closed", "open", "arrow"]

_OFFSETS: Final[dict[str, tuple[float, float, str, str]]] = {
    # (dx, dy) in points, horizontal and vertical alignment
    "n": (0, 7, "center", "bottom"),
    "ne": (5, 5, "left", "bottom"),
    "e": (7, 0, "left", "center"),
    "se": (5, -5, "left", "top"),
    "s": (0, -7, "center", "top"),
    "sw": (-5, -5, "right", "top"),
    "w": (-7, 0, "right", "center"),
    "nw": (-5, 5, "right", "bottom"),
    "c": (0, 0, "center", "center"),
}


def color(name: str | None) -> str | None:
    """Resolve a palette or named color; hex codes pass through."""
    if name is None or name == "none":
        return None
    if name in _PALETTE:
        return _PALETTE[name]
    if name in _NAMED:
        return _NAMED[name]
    if name.startswith("#"):
        return name
    raise ValueError(f"Unknown color {name!r}. Use a palette name, {sorted(_NAMED)} or a hex code.")


_MATH_NAMES: Final[dict[str, Any]] = {
    "sin": np.sin,
    "cos": np.cos,
    "tan": np.tan,
    "exp": np.exp,
    "ln": np.log,
    "log": np.log,
    "lg": np.log10,
    "sqrt": np.sqrt,
    "abs": np.abs,
    "pi": math.pi,
    "e": math.e,
    "arctan": np.arctan,
    "arcsin": np.arcsin,
    "arccos": np.arccos,
    # Piecewise: where(x < 0, -x, x**2). Comparisons work as in Python/numpy.
    "where": np.where,
}


def evaluate(expr: Expr, var: str, values: np.ndarray) -> np.ndarray:
    """Evaluate an expression string (or callable) on an array; undefined values become NaN."""
    if callable(expr):
        result = expr(values)
    else:
        code = compile(expr.replace("^", "**"), "<expr>", "eval")
        for name in code.co_names:
            if name not in _MATH_NAMES and name != var:
                raise ValueError(f"Unknown name {name!r} in {expr!r}")
        with np.errstate(all="ignore"):
            result = eval(code, {"__builtins__": {}}, {**_MATH_NAMES, var: values})  # noqa: S307
    out = np.broadcast_to(np.asarray(result, dtype=float), values.shape).astype(float)
    out[~np.isfinite(out)] = np.nan
    return out


def decimal_comma(value: float) -> str:
    """A tick label: integers plain, decimals with comma, minus as U+2212."""
    text = f"{value:g}" if abs(value - round(value)) > 1e-9 else str(int(round(value)))
    return text.replace("-", "−").replace(".", ",")


@dataclass
class Panel:
    """One drawing area. All coordinates are data units."""

    ax: Axes
    xlim: tuple[float, float]
    ylim: tuple[float, float]
    _z: int = field(default=3)

    # -- coordinate system ----------------------------------------------------------------------

    def _axes(
        self,
        *,
        axis_lines: bool,
        arrows: bool | Literal["both"],
        labels: tuple[str, str] | None,
        numbers: bool,
        ticks: tuple[Sequence[float], Sequence[float]] | None,
        grid: float | tuple[float, float] | None,
        grid_style: LineStyle,
        minor_grid: float | tuple[float, float] | None,
        origin: str | None,
        axis_color: str,
        axis_width: float,
        tick_size: float,
    ) -> None:
        (x0, x1), (y0, y1) = self.xlim, self.ylim
        ink = color(axis_color)
        cx = 0.0 if x0 <= 0 <= x1 else x0
        cy = 0.0 if y0 <= 0 <= y1 else y0
        for step, shade, lw in ((minor_grid, "#ececec", 0.4), (grid, "#cfcfcf", 0.6)):
            if not step:
                continue
            gx, gy = step if isinstance(step, tuple) else (step, step)
            for v in np.arange(math.ceil(x0 / gx) * gx, x1 + 1e-9, gx):
                self.ax.axvline(v, color=shade, lw=lw, ls=_DASHES[grid_style], zorder=1)
            for v in np.arange(math.ceil(y0 / gy) * gy, y1 + 1e-9, gy):
                self.ax.axhline(v, color=shade, lw=lw, ls=_DASHES[grid_style], zorder=1)
        if not axis_lines:
            return
        head = {True: "-|>", False: "-", "both": "<|-|>"}[arrows]
        for start, end in (((x0, cy), (x1, cy)), ((cx, y0), (cx, y1))):
            self.ax.add_patch(
                FancyArrowPatch(start, end, arrowstyle=head, mutation_scale=8 + 2.5 * axis_width,
                                lw=axis_width, color=ink, shrinkA=0, shrinkB=0, zorder=19, clip_on=False)
            )
        if labels:
            self.ax.annotate(labels[0], (x1, cy), xytext=(-2, 5), textcoords="offset points",
                             ha="right", va="bottom", fontsize=12, color=ink, style="italic")
            self.ax.annotate(labels[1], (cx, y1), xytext=(6, -2), textcoords="offset points",
                             ha="left", va="top", fontsize=12, color=ink, style="italic")
        if origin:
            self.ax.annotate(origin, (cx, cy), xytext=(-4, -4), textcoords="offset points",
                             ha="right", va="top", fontsize=12, color=ink, style="italic")
        if numbers and ticks:
            xt, yt = ticks
            for v in xt:
                if abs(v - cx) < 1e-12:
                    continue
                self.ax.plot([v, v], [cy, cy], marker="|", ms=6, color=ink, zorder=19)
                self.ax.annotate(decimal_comma(v), (v, cy), xytext=(0, -6), textcoords="offset points",
                                 ha="center", va="top", fontsize=tick_size, color=ink)
            for v in yt:
                if abs(v - cy) < 1e-12:
                    continue
                self.ax.plot([cx, cx], [v, v], marker="_", ms=6, color=ink, zorder=19)
                self.ax.annotate(decimal_comma(v), (cx, v), xytext=(-6, 0), textcoords="offset points",
                                 ha="right", va="center", fontsize=tick_size, color=ink)

    # -- curves ---------------------------------------------------------------------------------

    def function(
        self,
        expr: Expr,
        domain: tuple[float, float] | None = None,
        *,
        color: str = "black",
        width: float = 2.0,
        style: LineStyle = "solid",
        breaks: Sequence[float] = (),
        samples: int = 600,
        label: str | None = None,
        label_at: float | None = None,
        label_pos: Placement = "ne",
        ends: tuple[EndKind | None, EndKind | None] = (None, None),
    ) -> None:
        """Graph of y = expr(x). ``breaks`` splits the domain at vertical asymptotes or jumps.
        ``ends`` marks the endpoints (see ``endpoint``): "bracket" / "chevron" for closed / open
        ends in Norwegian interval style, "closed" / "open" for dot / ring, "arrow", or None."""
        a, b = domain or self.xlim
        cuts = [a, *sorted(c for c in breaks if a < c < b), b]
        span = self.ylim[1] - self.ylim[0]
        for lo, hi in zip(cuts, cuts[1:]):
            eps = (hi - lo) * 1e-6 if (lo in breaks or hi in breaks) else 0.0
            xs = np.linspace(lo + (eps if lo in breaks else 0), hi - (eps if hi in breaks else 0), samples)
            ys = evaluate(expr, "x", xs)
            # Keep far-out values finite but bounded so asymptotes leave the window cleanly.
            ys = np.clip(ys, self.ylim[0] - 2 * span, self.ylim[1] + 2 * span)
            self.ax.plot(xs, ys, color=_c(color), lw=width, ls=_DASHES[style], zorder=self._next(),
                         solid_capstyle="round")
        h = (b - a) * 1e-3
        for end, x, inner in zip(ends, (a, b), (a + h, b - h)):
            if end:
                y, yi = evaluate(expr, "x", np.array([x, inner]))
                self.endpoint((x, float(y)), (x - inner, float(y - yi)), end, color=color, width=width)
        if label:
            x = label_at if label_at is not None else a + 0.8 * (b - a)
            y = float(evaluate(expr, "x", np.array([x]))[0])
            self.text(x, y, label, pos=label_pos, color=color, size=13)

    def endpoint(
        self,
        at: Point,
        outward: Point,
        kind: EndKind,
        *,
        color: str = "black",
        width: float = 2.0,
        size: float = 5.0,
    ) -> None:
        """Mark the end of a curve or segment at ``at``; ``outward`` is the direction leaving it.

        - "bracket": closed end, a square bracket across the curve ("[" or "]").
        - "chevron": open end, an angle bracket pointing outward ("⟨" or "⟩").
        - "closed" / "open": filled dot / ring.
        - "arrow": filled arrowhead (the curve continues).
        Shapes are built in screen space, so they look the same whatever the axis scales."""
        if kind in ("closed", "open"):
            self.point(at[0], at[1], filled=kind == "closed", color=color, size=size + 1)
            return
        self.ax.apply_aspect()
        to_screen, to_data = self.ax.transData, self.ax.transData.inverted()
        p = np.array(to_screen.transform(at))
        q = np.array(to_screen.transform((at[0] + outward[0], at[1] + outward[1])))
        u = (q - p) / (np.linalg.norm(q - p) or 1.0)  # outward, screen units
        n = np.array([-u[1], u[0]])
        s = size * self.ax.figure.dpi / 72
        ink = _c(color)

        def draw(*pts: np.ndarray, fill: bool = False) -> None:
            data = to_data.transform(np.array(pts))
            if fill:
                self.ax.add_patch(Polygon(data, closed=True, facecolor=ink, edgecolor=ink, lw=0.8,
                                          zorder=self._next(), clip_on=False))
            else:
                self.ax.plot(data[:, 0], data[:, 1], color=ink, lw=width, zorder=self._next(),
                             solid_joinstyle="miter", solid_capstyle="butt", clip_on=False)

        if kind == "bracket":
            draw(p + n * s - u * s * 0.7, p + n * s, p - n * s, p - n * s - u * s * 0.7)
        elif kind == "chevron":
            draw(p - u * s * 1.1 + n * s, p, p - u * s * 1.1 - n * s)
        elif kind == "arrow":
            draw(p + u * s * 0.6, p - u * s * 1.4 + n * s * 0.8, p - u * s * 1.4 - n * s * 0.8, fill=True)
        else:
            raise ValueError(f"Unknown end kind {kind!r}")

    def brace(
        self,
        p: Point,
        q: Point,
        *,
        side: Literal["left", "right"] = "left",
        depth: float = 7.0,
        color: str = "black",
        width: float = 1.4,
        label: str | None = None,
        label_size: float = 13,
    ) -> None:
        """Curly brace from p to q, bulging to the given side (seen from p towards q); ``depth``
        in points. Use it for piecewise definitions or to mark a length."""
        self.ax.apply_aspect()
        to_screen, to_data = self.ax.transData, self.ax.transData.inverted()
        a, b = np.array(to_screen.transform(p)), np.array(to_screen.transform(q))
        u = (b - a) / (np.linalg.norm(b - a) or 1.0)
        n = np.array([-u[1], u[0]]) * (1 if side == "left" else -1)
        d = depth * self.ax.figure.dpi / 72
        length = np.linalg.norm(b - a)
        t = np.linspace(0, 1, 200)
        # Two half-braces: each rises from the end to depth/2, then to the tip at the middle.
        bulge = np.where(t < 0.5, _half_brace(t * 2), _half_brace((1 - t) * 2)) * d
        pts = a[None, :] + (t * length)[:, None] * u[None, :] + bulge[:, None] * n[None, :]
        data = to_data.transform(pts)
        self.ax.plot(data[:, 0], data[:, 1], color=_c(color), lw=width, zorder=self._next(),
                     solid_capstyle="round", clip_on=False)
        if label:
            tip = to_data.transform(a + u * length / 2 + n * (d + 4 * self.ax.figure.dpi / 72))
            self.ax.annotate(label, tip, ha="center", va="center", fontsize=label_size, color=_c(color))

    def parametric(
        self,
        fx: Expr,
        fy: Expr,
        t: tuple[float, float],
        *,
        color: str = "black",
        width: float = 2.0,
        style: LineStyle = "solid",
        samples: int = 600,
        fill: str | None = None,
        alpha: float = 1.0,
    ) -> None:
        """Curve (fx(t), fy(t)). With ``fill`` the closed curve is filled."""
        ts = np.linspace(t[0], t[1], samples)
        xs, ys = evaluate(fx, "t", ts), evaluate(fy, "t", ts)
        if fill:
            self.ax.fill(xs, ys, color=_c(fill), alpha=alpha, lw=0, zorder=self._next())
        if color != "none":
            self.ax.plot(xs, ys, color=_c(color), lw=width, ls=_DASHES[style], zorder=self._next())

    def fill_between(
        self,
        upper: Expr,
        domain: tuple[float, float],
        lower: Expr = "0*x",
        *,
        fill: str = "PRIMARY",
        alpha: float = 0.25,
        hatch: str | None = None,
        samples: int = 600,
    ) -> None:
        """Shade the region between two curves over ``domain``."""
        xs = np.linspace(domain[0], domain[1], samples)
        self.ax.fill_between(xs, evaluate(lower, "x", xs), evaluate(upper, "x", xs), color=_c(fill),
                             alpha=alpha, lw=0, hatch=hatch, zorder=self._next())

    # -- points, segments, shapes ---------------------------------------------------------------

    def point(
        self,
        x: float,
        y: float,
        label: str | None = None,
        *,
        pos: Placement = "ne",
        filled: bool = True,
        color: str = "black",
        size: float = 4.5,
        label_size: float = 14,
        italic: bool = True,
    ) -> None:
        """A dot (``filled=False`` gives an open ring, e.g. an excluded endpoint). Point names are
        italic, as in print."""
        self.ax.plot([x], [y], marker="o", ms=size, mfc=_c(color) if filled else "white", mec=_c(color),
                     mew=1.3, zorder=20, clip_on=False)
        if label:
            self.text(x, y, label, pos=pos, size=label_size, italic=italic)

    def segment(
        self,
        p: Point,
        q: Point,
        *,
        color: str = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
        arrow: Literal["none", "end", "start", "both"] = "none",
        label: str | None = None,
        label_at: float = 0.5,
        label_side: Literal["left", "right"] = "left",
        label_size: float = 13,
        ends: tuple[EndKind | None, EndKind | None] = (None, None),
    ) -> None:
        """Line segment from p to q, optionally with arrowheads (a vector), a label beside it, and
        end markers (``ends``, as in ``function``) for a piece of a graph that is a straight line."""
        heads = {"none": "-", "end": "-|>", "start": "<|-", "both": "<|-|>"}[arrow]
        self.ax.add_patch(
            FancyArrowPatch(p, q, arrowstyle=heads, mutation_scale=14, lw=width, color=_c(color),
                            linestyle=_DASHES[style], shrinkA=0, shrinkB=0, zorder=self._next(),
                            capstyle="round", joinstyle="miter")
        )
        if label:
            mx, my = p[0] + label_at * (q[0] - p[0]), p[1] + label_at * (q[1] - p[1])
            dx, dy = q[0] - p[0], q[1] - p[1]
            n = math.hypot(dx, dy) or 1.0
            sign = 1 if label_side == "left" else -1
            off = (-dy / n * 9 * sign, dx / n * 9 * sign)
            self.ax.annotate(label, (mx, my), xytext=off, textcoords="offset points", ha="center",
                             va="center", fontsize=label_size, color=_c(color), zorder=21)
        for end, at, other in zip(ends, (p, q), (q, p)):
            if end:
                self.endpoint(at, (at[0] - other[0], at[1] - other[1]), end, color=color, width=width)

    def line(self, p: Point, q: Point, **kwargs: Any) -> None:
        """The full line through p and q, clipped to the panel."""
        (x0, x1), (y0, y1) = self.xlim, self.ylim
        dx, dy = q[0] - p[0], q[1] - p[1]
        big = 4 * max(x1 - x0, y1 - y0) / (math.hypot(dx, dy) or 1.0)
        self.ax.plot([p[0] - big * dx, p[0] + big * dx], [p[1] - big * dy, p[1] + big * dy],
                     color=_c(kwargs.get("color", "black")), lw=kwargs.get("width", 1.6),
                     ls=_DASHES[kwargs.get("style", "solid")], zorder=self._next())

    def polyline(
        self,
        points: Sequence[Point],
        *,
        color: str = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
        closed: bool = False,
    ) -> None:
        pts = [*points, points[0]] if closed else list(points)
        self.ax.plot([p[0] for p in pts], [p[1] for p in pts], color=_c(color), lw=width,
                     ls=_DASHES[style], zorder=self._next(), solid_joinstyle="round")

    def polygon(
        self,
        points: Sequence[Point],
        *,
        fill: str | None = "PRIMARY",
        alpha: float = 0.25,
        edge: str | None = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
        hatch: str | None = None,
    ) -> None:
        """A filled and/or outlined polygon. ``hatch`` like "//" adds hatching (readable without color)."""
        if fill:
            self.ax.add_patch(Polygon(points, closed=True, facecolor=_c(fill), alpha=alpha, lw=0,
                                      hatch=hatch, zorder=self._next()))
        if edge:
            self.ax.add_patch(Polygon(points, closed=True, fill=False, edgecolor=_c(edge), lw=width,
                                      ls=_DASHES[style], zorder=self._next(), joinstyle="round"))

    def rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        *,
        rounded: float = 0.0,
        fill: str | None = None,
        alpha: float = 1.0,
        edge: str | None = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
    ) -> None:
        """Axis-parallel rectangle, optionally with rounded corners (radius in data units)."""
        self.ax.add_patch(
            FancyBboxPatch((x + rounded, y + rounded), w - 2 * rounded, h - 2 * rounded,
                           boxstyle=f"round,pad={rounded}" if rounded else "square,pad=0",
                           facecolor=_c(fill) if fill else "none", alpha=alpha if fill else 1.0,
                           edgecolor=_c(edge) if edge else "none", lw=width, ls=_DASHES[style],
                           zorder=self._next())
        )

    def circle(self, center: Point, r: float, **kwargs: Any) -> None:
        self.ellipse(center, 2 * r, 2 * r, **kwargs)

    def ellipse(
        self,
        center: Point,
        w: float,
        h: float,
        *,
        angle: float = 0.0,
        fill: str | None = None,
        alpha: float = 1.0,
        edge: str | None = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
    ) -> None:
        """Ellipse with full width w and height h (data units), rotated ``angle`` degrees."""
        self.ax.add_patch(Ellipse(center, w, h, angle=angle, facecolor=_c(fill) if fill else "none",
                                  alpha=alpha if fill else 1.0, edgecolor=_c(edge) if edge else "none",
                                  lw=width, ls=_DASHES[style], zorder=self._next()))

    def arc(
        self,
        center: Point,
        w: float,
        h: float,
        theta: tuple[float, float],
        *,
        angle: float = 0.0,
        color: str = "black",
        width: float = 1.6,
        style: LineStyle = "solid",
    ) -> None:
        """Part of an ellipse from theta[0] to theta[1] degrees (counter-clockwise)."""
        self.ax.add_patch(Arc(center, w, h, angle=angle, theta1=theta[0], theta2=theta[1],
                              edgecolor=_c(color), lw=width, ls=_DASHES[style], zorder=self._next()))

    def right_angle(self, vertex: Point, p: Point, q: Point, *, size: float | None = None,
                    color: str = "black", width: float = 1.2) -> None:
        """Square right-angle mark at ``vertex`` between the rays towards p and q."""
        s = size if size is not None else 0.04 * (self.xlim[1] - self.xlim[0])
        u, v = _unit(vertex, p), _unit(vertex, q)
        a = (vertex[0] + s * u[0], vertex[1] + s * u[1])
        c = (vertex[0] + s * v[0], vertex[1] + s * v[1])
        b = (a[0] + s * v[0], a[1] + s * v[1])
        self.polyline([a, b, c], color=color, width=width)

    def angle_arc(self, vertex: Point, p: Point, q: Point, *, radius: float | None = None,
                  label: str | None = None, color: str = "black", width: float = 1.2) -> None:
        """Arc for the angle at ``vertex`` from ray vertex→p counter-clockwise to vertex→q."""
        r = radius if radius is not None else 0.06 * (self.xlim[1] - self.xlim[0])
        t1 = math.degrees(math.atan2(p[1] - vertex[1], p[0] - vertex[0]))
        t2 = math.degrees(math.atan2(q[1] - vertex[1], q[0] - vertex[0]))
        self.arc(vertex, 2 * r, 2 * r, (t1, t2), color=color, width=width)
        if label:
            mid = math.radians((t1 + ((t2 - t1) % 360) / 2))
            self.text(vertex[0] + 1.6 * r * math.cos(mid), vertex[1] + 1.6 * r * math.sin(mid), label,
                      pos="c", size=12)

    def text(
        self,
        x: float,
        y: float,
        s: str,
        *,
        pos: Placement = "c",
        size: float = 12,
        color: str = "black",
        italic: bool = False,
        bold: bool = False,
        box: bool = False,
    ) -> None:
        """Text anchored at (x, y). ``pos`` places it beside the anchor, like a point label."""
        dx, dy, ha, va = _OFFSETS[pos]
        self.ax.annotate(s, (x, y), xytext=(dx, dy), textcoords="offset points", ha=ha, va=va,
                         fontsize=size, color=_c(color), style="italic" if italic else "normal",
                         weight="bold" if bold else "normal", zorder=22,
                         bbox={"boxstyle": "square,pad=0.15", "facecolor": "white", "edgecolor": "none"}
                         if box else None)

    def raw(self, draw: Callable[[Axes], None]) -> None:
        """Escape hatch: draw directly with matplotlib on the panel's Axes. Use it only for what
        the methods above can't do, and keep the style (colors via ``color()``, no titles)."""
        draw(self.ax)

    def title(self, s: str, *, size: float = 13) -> None:
        """Caption above the panel (e.g. "A" or "Graf 3")."""
        self.ax.set_title(s, fontsize=size, color=_c("black"), pad=6)

    def _next(self) -> int:
        self._z += 1
        return self._z


def _c(name: str | None) -> str:
    return color(name) or "none"


def _half_brace(s: np.ndarray) -> np.ndarray:
    """Profile of half a curly brace, from the end (s=0) to the tip (s=1), in units of its depth."""
    rise = 0.5 * (1 - (1 - np.minimum(s / 0.22, 1)) ** 2)
    tip = 0.5 * np.maximum(0, (s - 0.78) / 0.22) ** 2
    return rise + tip


def _unit(a: Point, b: Point) -> Point:
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy) or 1.0
    return dx / n, dy / n


class Projection:
    """Projection of 3D points to the drawing plane, for solids (boxes, pyramids, hemispheres).
    ``azimuth`` turns around the vertical z-axis, ``elevation`` tilts towards the viewer, both in
    degrees. Parallel by default; with ``distance`` (camera distance from ``target``, in the
    solid's units) it is a perspective projection, like a photo or a drawing program's 3D view.
    Draw hidden edges yourself with ``style="dashed"``."""

    def __init__(
        self,
        azimuth: float = 30.0,
        elevation: float = 20.0,
        *,
        distance: float | None = None,
        target: tuple[float, float, float] = (0.0, 0.0, 0.0),
    ) -> None:
        a, e = math.radians(azimuth), math.radians(elevation)
        self._ex = (math.cos(a), math.sin(a), 0.0)
        self._ey = (-math.sin(a) * math.sin(e), math.cos(a) * math.sin(e), math.cos(e))
        # Towards the viewer: ex × ey.
        self._ez = (math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))
        self._distance = distance
        self._target = target

    def p(self, x: float, y: float, z: float) -> Point:
        u = x * self._ex[0] + y * self._ex[1] + z * self._ex[2]
        v = x * self._ey[0] + y * self._ey[1] + z * self._ey[2]
        if self._distance is None:
            return (u, v)
        tx, ty, tz = self._target
        tu = tx * self._ex[0] + ty * self._ex[1] + tz * self._ex[2]
        tv = tx * self._ey[0] + ty * self._ey[1] + tz * self._ey[2]
        depth = (x - tx) * self._ez[0] + (y - ty) * self._ez[1] + (z - tz) * self._ez[2]
        k = self._distance / (self._distance - depth)
        return (tu + (u - tu) * k, tv + (v - tv) * k)

    def circle(self, center: tuple[float, float, float], r: float, *, normal: str = "z",
               theta: tuple[float, float] = (0.0, 360.0), samples: int = 200) -> list[Point]:
        """Projected points of a circle in the plane perpendicular to the x, y or z axis."""
        cx, cy, cz = center
        out = []
        for t in np.radians(np.linspace(theta[0], theta[1], samples)):
            c, s = r * math.cos(t), r * math.sin(t)
            xyz = {"z": (cx + c, cy + s, cz), "y": (cx + c, cy, cz + s), "x": (cx, cy + c, cz + s)}[normal]
            out.append(self.p(*xyz))
        return out


class Scene:
    """A figure with one or more panels. ``Scene(width, height)`` has one panel; use
    ``Scene.grid`` for several (like eight small graphs A–H)."""

    def __init__(self, width: float = 6.0, height: float = 4.0, *, rows: int = 1, cols: int = 1,
                 title_space: float = 0.0) -> None:
        self.width, self.height, self.rows, self.cols = width, height, rows, cols
        #: Share of each panel's height kept free above it for a title (use with ``Panel.title``).
        self.title_space = title_space
        self._calls: list[Callable[[Figure], None]] = []
        self._panels: list[dict[str, Any]] = []

    @classmethod
    def grid(cls, rows: int, cols: int, *, panel_width: float = 2.2, panel_height: float = 1.9,
             title_space: float = 0.0) -> Scene:
        """Several panels in rows and columns. With titles ("A", "Graf 3"), set ``title_space``
        (e.g. 0.18) so a title doesn't collide with the panel above."""
        return cls(cols * panel_width, rows * panel_height, rows=rows, cols=cols, title_space=title_space)

    def axes(
        self,
        x: tuple[float, float],
        y: tuple[float, float],
        *,
        panel: int = 0,
        aspect: Literal["equal", "auto"] = "equal",
        axis_lines: bool = True,
        arrows: bool | Literal["both"] = True,
        labels: tuple[str, str] | None = ("x", "y"),
        numbers: bool = True,
        ticks: tuple[Sequence[float], Sequence[float]] | float | None = 1.0,
        grid: float | tuple[float, float] | None = None,
        grid_style: LineStyle = "solid",
        minor_grid: float | tuple[float, float] | None = None,
        origin: str | None = None,
        axis_color: str = "black",
        axis_width: float = 1.5,
        tick_size: float = 10,
    ) -> Panel:
        """A panel with a coordinate system. ``axis_lines=False`` gives a blank drawing area
        (for geometry and solids). ``ticks`` is a step or explicit lists; ``numbers=False`` hides
        all numbers (figures "without scale"). ``arrows="both"`` puts arrowheads on both ends,
        ``minor_grid`` adds a fainter grid between the ``grid`` lines."""
        if isinstance(ticks, (int, float)):
            step = float(ticks)
            ticks = (
                [v for v in np.arange(math.ceil(x[0] / step) * step, x[1] - step * 0.3, step)],
                [v for v in np.arange(math.ceil(y[0] / step) * step, y[1] - step * 0.3, step)],
            )
        spec = dict(x=x, y=y, panel=panel, aspect=aspect, axis_lines=axis_lines, arrows=arrows,
                    labels=labels, numbers=numbers, ticks=ticks, grid=grid, grid_style=grid_style,
                    minor_grid=minor_grid, origin=origin, axis_color=axis_color, axis_width=axis_width,
                    tick_size=tick_size)
        holder = _PanelProxy(spec)
        self._panels.append({"spec": spec, "proxy": holder})
        return holder  # type: ignore[return-value]

    def drawing(self, x: tuple[float, float], y: tuple[float, float], *, panel: int = 0) -> Panel:
        """A blank panel without axes, for geometry, diagrams and solids."""
        return self.axes(x, y, panel=panel, axis_lines=False, labels=None, numbers=False, ticks=None)

    def render(self) -> tuple[str, bytes]:
        """SVG text and PNG bytes (200 dpi)."""
        with matplotlib.rc_context(_STYLE):
            fig = Figure(figsize=(self.width, self.height), dpi=72, facecolor="white")
            FigureCanvasAgg(fig)
            for entry in self._panels:
                spec = entry["spec"]
                r, c = divmod(spec["panel"], self.cols)
                pad = 0.06
                w, h = 1 / self.cols, 1 / self.rows
                top = self.title_space * h
                ax = fig.add_axes((c * w + pad * w, 1 - (r + 1) * h + pad * h,
                                   w * (1 - 2 * pad), h * (1 - 2 * pad) - top))
                ax.set_xlim(*spec["x"])
                ax.set_ylim(*spec["y"])
                ax.set_aspect(spec["aspect"], adjustable="box")
                ax.axis("off")
                panel = Panel(ax, spec["x"], spec["y"])
                panel._axes(**{k: v for k, v in spec.items() if k not in ("x", "y", "panel", "aspect")})
                entry["proxy"]._replay(panel)
            svg, png64 = lagre(fig, med_png=True)
        return svg, base64.b64decode(png64 or "")

    def save(self, stem: str | Path) -> tuple[Path, Path]:
        """Write ``stem.svg`` and ``stem.png``."""
        stem = Path(stem)
        stem.parent.mkdir(parents=True, exist_ok=True)
        svg, png = self.render()
        svg_path, png_path = stem.with_suffix(".svg"), stem.with_suffix(".png")
        svg_path.write_text(svg, encoding="utf-8")
        png_path.write_bytes(png)
        return svg_path, png_path


class _PanelProxy:
    """Records drawing calls so a scene can be rendered (and re-rendered) inside the style context."""

    def __init__(self, spec: dict[str, Any]) -> None:
        self._spec = spec
        self._calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def __getattr__(self, name: str) -> Callable[..., None]:
        if name.startswith("_") or not callable(getattr(Panel, name, None)):
            raise AttributeError(name)

        def record(*args: Any, **kwargs: Any) -> None:
            self._calls.append((name, args, kwargs))

        return record

    @property
    def xlim(self) -> tuple[float, float]:
        return self._spec["x"]

    @property
    def ylim(self) -> tuple[float, float]:
        return self._spec["y"]

    def _replay(self, panel: Panel) -> None:
        for name, args, kwargs in self._calls:
            getattr(panel, name)(*args, **kwargs)
