"""Eksamen R1 høsten 2025, Del 2 Oppgave 6: eight graphs A-H, each with its own axis scale."""

from motorer.figurmotor.scene import Scene

# (title, expression, x range, y range, x ticks, y ticks, grid (x, y), origin label)
_PANELS = [
    ("A", "(ln(2))^2*2^x", (-4.95, 3.87), (-1.0, 6.0), [-4, -2, 2], [2, 4], (1, 1), "0"),
    ("B", "x^3 - 1", (-3.87, 4.95), (-3.9, 2.97), [-2, 2, 4], [2, -2], (1, 1), "0"),
    ("C", "6*x", (-0.99, 1.22), (-1.97, 4.9), [1], [2, 4], (0.25, 1), "0"),
    ("D", "12*x^2", (-1.9, 2.5), (-1.04, 5.77), [-1, 1, 2], [2, 4], (0.5, 1), "0"),
    ("E", "x^2 - 2", (-3.9, 4.9), (-2.97, 3.9), [-2, 2, 4], [2, -2], (1, 1), "0"),
    ("F", "x^4 - 1", (-3.84, 4.97), (-2.03, 5.05), [-2, 2, 4], [2, 4], (1, 1), "0"),
    ("G", "2^x", (-4.95, 3.93), (-0.99, 6.0), [-4, -2, 2], [2, 4], (1, 1), "0"),
    ("H", "2 + 0*x", (-3.9, 4.9), (-2.97, 3.9), [-2, 2, 4], [2, -2], (1, 1), "0"),
]


def figure() -> Scene:
    scene = Scene.grid(2, 4, panel_width=2.7, panel_height=2.2)
    for i, (name, expr, xr, yr, xt, yt, grid, origin) in enumerate(_PANELS):
        ax = scene.axes(x=xr, y=yr, panel=i, aspect="auto", ticks=(xt, yt), grid=grid,
                        grid_style="dashed", origin=origin)
        ax.function(expr, domain=xr, color="black", width=2.0)
        ax.title(name)
    return scene
