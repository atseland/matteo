"""Finner LaTeX (TinyTeX i hjemmemappen) og legger den i PATH før Manim trenger den."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

_CANDIDATES = [
    Path.home() / "Library/TinyTeX/bin/universal-darwin",  # macOS, installert uten sudo
    Path.home() / ".TinyTeX/bin/x86_64-linux",
    Path.home() / ".TinyTeX/bin/aarch64-linux",
]


def ensure_tex_on_path() -> Path | None:
    """Sørg for at `latex` og `dvisvgm` finnes i PATH. Returnerer mappen som ble lagt til, eller None."""
    if shutil.which("latex") and shutil.which("dvisvgm"):
        return None
    for cand in _CANDIDATES:
        if (cand / "latex").exists():
            os.environ["PATH"] = f"{cand}{os.pathsep}{os.environ.get('PATH', '')}"
            return cand
    return None


def tex_available() -> bool:
    ensure_tex_on_path()
    return bool(shutil.which("latex") and shutil.which("dvisvgm"))

ENV_RAPPORT = "CAMPUS_ANIM_RAPPORT"  # sti: `render` ber om tidsrapporten fra selve renderen (T14, C-F1)
