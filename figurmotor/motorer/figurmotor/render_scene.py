"""Render a scene spec to SVG and PNG, optionally next to the original for comparison.

    uv run python -m motorer.figurmotor.render_scene path/to/spec.py [--out DIR] [--compare ORIGINAL.png]

A spec is a Python file with a function ``figure() -> Scene`` (see ``scene.py``). Output goes next
to the spec unless ``--out`` is given: ``<stem>.svg``, ``<stem>.png`` and, with ``--compare``,
``<stem>.compare.png`` (original left, rendering right, same height).
"""

import argparse
import importlib.util
import io
import sys
from pathlib import Path

from PIL import Image, ImageDraw

from motorer.figurmotor.scene import Scene


def load(spec_path: Path) -> Scene:
    spec = importlib.util.spec_from_file_location(spec_path.stem.replace("-", "_"), spec_path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"Cannot load {spec_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    scene = module.figure()
    if not isinstance(scene, Scene):
        raise SystemExit(f"{spec_path}: figure() must return a Scene")
    return scene


def side_by_side(original: Path, rendered: bytes, out: Path, height: int = 700) -> None:
    left = Image.open(original).convert("RGB")
    right = Image.open(io.BytesIO(rendered)).convert("RGB")
    left = left.resize((max(1, left.width * height // left.height), height))
    right = right.resize((max(1, right.width * height // right.height), height))
    gap = 40
    canvas = Image.new("RGB", (left.width + right.width + gap, height + 30), "white")
    canvas.paste(left, (0, 30))
    canvas.paste(right, (left.width + gap, 30))
    draw = ImageDraw.Draw(canvas)
    draw.text((10, 8), "ORIGINAL", fill="black")
    draw.text((left.width + gap + 10, 8), "FIGURMOTOR", fill="black")
    draw.line([(left.width + gap // 2, 0), (left.width + gap // 2, height + 30)], fill="#999999", width=2)
    canvas.save(out)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("spec", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--compare", type=Path, help="original image to show next to the rendering")
    args = parser.parse_args(argv)

    scene = load(args.spec)
    out_dir = args.out or args.spec.parent
    svg_path, png_path = scene.save(out_dir / args.spec.stem)
    print(f"wrote {svg_path} and {png_path}")
    if args.compare:
        compare_path = out_dir / f"{args.spec.stem}.compare.png"
        side_by_side(args.compare, png_path.read_bytes(), compare_path)
        print(f"wrote {compare_path}")


if __name__ == "__main__":
    sys.exit(main())
