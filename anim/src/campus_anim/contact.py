"""Kontaktark: ett bilde per animasjon, med feil (rødt) og advarsler (oransje) tegnet inn."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .layout import BBox, Issue
from .theme import CAPTION, FRAME_H, FRAME_W

TILE_W = 640
COLS = 3
PER_SHEET = 15
HEADER = 22


def _to_px(b: BBox, w: int, h: int) -> tuple[int, int, int, int]:
    def x(v: float) -> int:
        return int((v + FRAME_W / 2) / FRAME_W * w)

    def y(v: float) -> int:
        return int((FRAME_H / 2 - v) / FRAME_H * h)

    return (x(b[0]), y(b[3]), x(b[2]), y(b[1]))


def _font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for p in (
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def build_sheets(frames: list[tuple[int, str | None, float, Path]], issues: list[Issue], out_dir: Path) -> list[Path]:
    """frames: (play, beat, t, png). Returnerer stiene til kontaktarkene."""
    by_play: dict[int, list[Issue]] = {}
    for i in issues:
        by_play.setdefault(i.play, []).append(i)
    font = _font(15)
    sheets: list[Path] = []
    for s in range(0, len(frames), PER_SHEET):
        chunk = frames[s : s + PER_SHEET]
        tiles: list[Image.Image] = []
        for play, beat, t, png in chunk:
            im = Image.open(png).convert("RGB")
            w, h = im.size
            d = ImageDraw.Draw(im)
            cap = _to_px((CAPTION.x0, CAPTION.y0, CAPTION.x1, CAPTION.y1), w, h)
            d.rectangle(cap, outline=(70, 70, 90), width=1)
            for i in by_play.get(play, []):
                color = (255, 60, 60) if i.level == "feil" else (255, 160, 40)
                for b in i.bboxes:
                    d.rectangle(_to_px(b, w, h), outline=color, width=3)
            im = im.resize((TILE_W, int(TILE_W * h / w)))
            framed = Image.new("RGB", (TILE_W, im.height + HEADER), (0, 0, 0))
            framed.paste(im, (0, HEADER))
            im = framed
            d = ImageDraw.Draw(im)
            n_err = sum(1 for i in by_play.get(play, []) if i.level == "feil")
            n_warn = sum(1 for i in by_play.get(play, []) if i.level == "advarsel")
            tag = f"#{play}  {beat or '-'}  {t:.1f}s"
            if n_err or n_warn:
                tag += f"  F{n_err} A{n_warn}"
            d.text((5, 2), tag, fill=(255, 255, 255) if not n_err else (255, 90, 90), font=font)
            tiles.append(im)
        th = tiles[0].height
        rows = (len(tiles) + COLS - 1) // COLS
        sheet = Image.new("RGB", (COLS * TILE_W + (COLS - 1) * 4, rows * th + (rows - 1) * 4), (40, 40, 40))
        for k, tile in enumerate(tiles):
            sheet.paste(tile, ((k % COLS) * (TILE_W + 4), (k // COLS) * (th + 4)))
        path = out_dir / f"kontaktark-{s // PER_SHEET + 1}.png"
        sheet.save(path)
        sheets.append(path)
    return sheets
