"""campus_anim: Manim-motor for pedagogiske mattevideoer.

Scener skriver `from campus_anim import *`. Det gir hele Manim CE 0.22 pluss motorens navn.
"""

from .env import ensure_tex_on_path

ensure_tex_on_path()

from manim import *  # noqa: E402, F403  # pyright: ignore[reportWildcardImportFromLibrary]

from .scene import CampusScene, reading_time  # noqa: E402
from .theme import (  # noqa: E402
    BG,
    CAPTION,
    FOCUS,
    LEFT_ZONE,
    MONEY,
    MUTED,
    NEGATIVE,
    OPERATION,
    POSITIVE,
    PRIMARY,
    RESULT,
    RIGHT_ZONE,
    SAFE,
    SECONDARY,
    STAGE,
    TEXT,
    TITLE,
    NbDecimal,
    Zone,
    apply_defaults,
    nb,
    nb_text,
)

apply_defaults()
