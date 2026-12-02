"""Layoutsjekk etter hver animasjon: tekst over tekst, tekst utenfor bildet, linjer gjennom tekst,
og objekter som går inn i undertekstsonen.

Sjekken ser på tilstanden etter at en animasjon er ferdig, ikke midt i overgangene.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass, field
from typing import Literal

import numpy as np
from manim import (
    DL,
    UR,
    BackgroundRectangle,
    DecimalNumber,
    ManimColor,
    MarkupText,
    Mobject,
    Paragraph,
    SingleStringMathTex,
    Text,
    ValueTracker,
    VMobject,
)

from .theme import BG, CAPTION, FRAME, SAFE, TITLE

TEXT_TYPES: tuple[type, ...] = (SingleStringMathTex, Text, MarkupText, Paragraph, DecimalNumber)

BBox = tuple[float, float, float, float]  # x0, y0, x1, y1
Level = Literal["feil", "advarsel"]


@dataclass
class Issue:
    level: Level
    kind: str
    message: str
    play: int
    beat: str | None
    t: float
    bboxes: list[BBox] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def bbox(m: Mobject) -> BBox:
    a, b = m.get_critical_point(DL), m.get_critical_point(UR)
    return (float(a[0]), float(a[1]), float(b[0]), float(b[1]))


def area(b: BBox) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def intersection(a: BBox, b: BBox) -> float:
    return area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def shrink(b: BBox, d: float) -> BBox:
    return (b[0] + d, b[1] + d, b[2] - d, b[3] - d)


def outside(b: BBox, zone_bbox: BBox, tol: float = 0.02) -> bool:
    return (
        b[0] < zone_bbox[0] - tol or b[1] < zone_bbox[1] - tol or b[2] > zone_bbox[2] + tol or b[3] > zone_bbox[3] + tol
    )


def zbox(z: object) -> BBox:
    return (z.x0, z.y0, z.x1, z.y1)  # type: ignore[attr-defined]


def is_visible(m: Mobject) -> bool:
    for sm in m.family_members_with_points():
        if isinstance(sm, ValueTracker):  # lagrer verdien som et punkt, men vises aldri
            continue
        if not isinstance(sm, VMobject):
            return True
        if sm.get_fill_opacity() > 0.05:
            return True
        if sm.get_stroke_opacity() > 0.05 and sm.get_stroke_width() > 0:
            return True
    return False


def label(m: Mobject) -> str:
    for attr in ("tex_string", "text", "original_text"):
        v = getattr(m, attr, None)
        if isinstance(v, str) and v.strip():
            v = " ".join(v.split())
            return f"{type(m).__name__}('{v[:40]}')"
    if isinstance(m, DecimalNumber):
        return f"{type(m).__name__}({m.get_value():.3g})"
    return type(m).__name__


def _ignored(m: Mobject) -> bool:
    return bool(getattr(m, "campus_ignore_layout", False))


def collect_texts(mobs: Iterable[Mobject]) -> list[Mobject]:
    out: list[Mobject] = []

    def walk(m: Mobject) -> None:
        if _ignored(m):
            return
        if isinstance(m, TEXT_TYPES):
            if is_visible(m):
                out.append(m)
            return
        for sm in m.submobjects:
            walk(sm)

    for m in mobs:
        walk(m)
    return out


def collect_strokes(mobs: Iterable[Mobject]) -> Iterator[VMobject]:
    """Synlige linjer/kurver som ikke er tekst og ikke fylte flater."""

    def walk(m: Mobject) -> Iterator[VMobject]:
        if _ignored(m) or isinstance(m, TEXT_TYPES) or isinstance(m, BackgroundRectangle):
            return
        if isinstance(m, VMobject) and len(m.points) > 0:
            if m.get_stroke_opacity() > 0.3 and m.get_stroke_width() > 0.5 and m.get_fill_opacity() < 0.3:
                yield m
        for sm in m.submobjects:
            yield from walk(sm)

    for m in mobs:
        yield from walk(m)


def collect_fills(mobs: Iterable[Mobject]) -> Iterator[VMobject]:
    """Synlige fylte flater (søyler, rektangler, områder) som ikke er tekst."""

    def walk(m: Mobject) -> Iterator[VMobject]:
        if _ignored(m) or isinstance(m, TEXT_TYPES) or isinstance(m, BackgroundRectangle):
            return
        if isinstance(m, VMobject) and len(m.points) > 0 and m.get_fill_opacity() > 0.3 and _fyllareal(m) > 0.005:
            yield m
        for sm in m.submobjects:
            yield from walk(sm)

    for m in mobs:
        yield from walk(m)


def _fyllareal(m: VMobject) -> float:
    """Arealet fyllet faktisk dekker (skolisseformelen over punktene). En linje som er dempet med set_opacity har
    fyllopasitet, men dekker ingenting."""
    p = m.points
    return float(abs(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(p[:, 1], np.roll(p[:, 0], -1))) / 2)


def _sample(m: VMobject, n: int = 60) -> np.ndarray:
    pts = m.points
    if len(pts) == 0:
        return np.zeros((0, 3))
    if len(pts) <= n:
        return pts
    idx = np.linspace(0, len(pts) - 1, n).astype(int)
    return pts[idx]


def check_state(
    top_level: list[Mobject],
    *,
    caption: Mobject | None,
    title: Mobject | None,
    play: int,
    beat: str | None,
    t: float,
) -> list[Issue]:
    issues: list[Issue] = []
    scene_mobs = [m for m in top_level if m is not caption and m is not title]
    texts = collect_texts(scene_mobs)
    all_texts = texts + ([caption] if caption is not None else []) + ([title] if title is not None else [])

    # 1. Tekst utenfor bildet (feil) og utenfor sikker sone (advarsel)
    for tm in all_texts:
        b = bbox(tm)
        if outside(b, zbox(FRAME)):
            issues.append(Issue("feil", "utenfor_bildet", f"{label(tm)} går utenfor bildet", play, beat, t, [b]))
        elif outside(b, zbox(SAFE)):
            issues.append(Issue("advarsel", "utenfor_marg", f"{label(tm)} går utenfor margen", play, beat, t, [b]))

    # 2. Tekst over tekst
    for i in range(len(all_texts)):
        for j in range(i + 1, len(all_texts)):
            a, b = bbox(all_texts[i]), bbox(all_texts[j])
            inter = intersection(shrink(a, 0.02), shrink(b, 0.02))
            if inter > 0.03 * min(area(a), area(b)) and inter > 0.002:
                issues.append(
                    Issue(
                        "feil",
                        "tekst_overlapp",
                        f"{label(all_texts[i])} overlapper {label(all_texts[j])}",
                        play,
                        beat,
                        t,
                        [a, b],
                    )
                )

    # 3. Andre objekter inn i undertekst- eller tittelsonen
    cap_box, title_box = zbox(CAPTION), zbox(TITLE)
    for m in scene_mobs:
        if _ignored(m) or not is_visible(m):
            continue
        b = bbox(m)
        if intersection(b, (cap_box[0], cap_box[1], cap_box[2], cap_box[3] - 0.05)) > 0.01:
            issues.append(
                Issue("feil", "i_undertekstsonen", f"{label(m)} går inn i undertekstsonen", play, beat, t, [b])
            )
        if title is not None and intersection(b, bbox(title)) > 0.01:
            issues.append(Issue("advarsel", "over_tittel", f"{label(m)} dekker tittelen", play, beat, t, [b]))
        elif intersection(b, (title_box[0], title_box[1] + 0.05, title_box[2], title_box[3])) > 0.01 and isinstance(
            m, TEXT_TYPES
        ):
            issues.append(Issue("advarsel", "i_tittelsonen", f"{label(m)} ligger i tittelsonen", play, beat, t, [b]))
        if outside(b, zbox(FRAME), tol=0.05):
            issues.append(Issue("advarsel", "utenfor_bildet", f"{label(m)} går utenfor bildet", play, beat, t, [b]))

    # 4. Tekst som delvis dekker en fylt figur (helt inni er greit: etikett i søyle)
    for tm in texts:
        tb = shrink(bbox(tm), 0.03)
        for f in collect_fills(scene_mobs):
            fb = bbox(f)
            inter = intersection(tb, fb)
            if inter > 0.01 and inter < 0.95 * area(tb):
                issues.append(
                    Issue(
                        "advarsel",
                        "tekst_over_figur",
                        f"{label(tm)} dekker delvis {label(f)}",
                        play,
                        beat,
                        t,
                        [bbox(tm)],
                    )
                )
                break

    # 5. Linjer/kurver som går gjennom tekst
    text_boxes = [(tm, shrink(bbox(tm), 0.04)) for tm in texts]
    if text_boxes:
        for s in collect_strokes(scene_mobs):
            pts = _sample(s)
            if len(pts) == 0:
                continue
            for tm, tb in text_boxes:
                if tb[2] <= tb[0] or tb[3] <= tb[1]:
                    continue
                inside = (pts[:, 0] > tb[0]) & (pts[:, 0] < tb[2]) & (pts[:, 1] > tb[1]) & (pts[:, 1] < tb[3])
                if inside.any():
                    issues.append(
                        Issue(
                            "advarsel",
                            "linje_gjennom_tekst",
                            f"{label(s)} går gjennom {label(tm)}",
                            play,
                            beat,
                            t,
                            [bbox(tm)],
                        )
                    )

    # 6. Kontrast mot bakgrunnen (WCAG 1.4.3 for tekst, 1.4.11 for grafikk)
    issues.extend(_check_contrast(scene_mobs, all_texts, play=play, beat=beat, t=t))
    return issues


TEKST_KRAV = 4.5  # WCAG 1.4.3
GRAFIKK_KRAV = 3.0  # WCAG 1.4.11


def _rgb(c: object) -> np.ndarray:
    return np.array(ManimColor(c).to_rgb(), dtype=float)  # type: ignore[arg-type]


def _lum(rgb: np.ndarray) -> float:
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    return float(0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2])


def contrast(a: np.ndarray, b: np.ndarray) -> float:
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def _blend(fg: np.ndarray, opacity: float, under: np.ndarray) -> np.ndarray:
    return opacity * fg + (1 - opacity) * under


def _under(m: Mobject, fills: list[VMobject], bg: np.ndarray) -> np.ndarray:
    """Fargen bak midten av m: den øverste fylte flaten som dekker midten, ellers bakgrunnen."""
    c = m.get_center()
    under = bg
    for f in fills:
        b = bbox(f)
        if b[0] <= c[0] <= b[2] and b[1] <= c[1] <= b[3] and f is not m and _inni(c, f.points):
            under = _blend(_rgb(f.get_fill_color()), f.get_fill_opacity(), under)
    return under


def _inni(c: np.ndarray, pts: np.ndarray) -> bool:
    """Ligger punktet c inni formen? Strålekasting over punktene (Bézier-kontrollpunktene er nær nok kurven)."""
    x, y = pts[:, 0], pts[:, 1]
    x2, y2 = np.roll(x, -1), np.roll(y, -1)
    krysser = (y > c[1]) != (y2 > c[1])
    with np.errstate(divide="ignore", invalid="ignore"):
        xs = x + (c[1] - y) * (x2 - x) / (y2 - y)
    return bool(np.count_nonzero(krysser & (c[0] < xs)) % 2)


def _check_contrast(
    scene_mobs: list[Mobject], all_texts: list[Mobject], *, play: int, beat: str | None, t: float
) -> list[Issue]:
    issues: list[Issue] = []
    bg = _rgb(BG)
    fills = list(collect_fills(scene_mobs))
    for tm in all_texts:
        for sm in tm.family_members_with_points():
            if not isinstance(sm, VMobject) or sm.get_fill_opacity() <= 0.05:
                continue
            under = _under(tm, fills, bg)
            k = contrast(_blend(_rgb(sm.get_fill_color()), sm.get_fill_opacity(), under), under)
            if k < TEKST_KRAV:
                farge = ManimColor(sm.get_fill_color()).to_hex()
                issues.append(
                    Issue(
                        "advarsel",
                        "lav_kontrast_tekst",
                        f"{label(tm)} har {farge} med kontrast {k:.1f}:1 (krav {TEKST_KRAV}:1)",
                        play,
                        beat,
                        t,
                        [bbox(tm)],
                    )
                )
                break
    for s in collect_strokes(scene_mobs):
        if s.get_stroke_opacity() < 0.5:
            continue  # svake hjelpelinjer (rutenett) er pynt, ikke innhold
        k = contrast(_blend(_rgb(s.get_stroke_color()), s.get_stroke_opacity(), bg), bg)
        if k < GRAFIKK_KRAV:
            farge = ManimColor(s.get_stroke_color()).to_hex()
            issues.append(
                Issue(
                    "advarsel",
                    "lav_kontrast_linje",
                    f"{label(s)} har {farge} med kontrast {k:.1f}:1 (krav {GRAFIKK_KRAV}:1)",
                    play,
                    beat,
                    t,
                    [bbox(s)],
                )
            )
    for f in fills:
        if f.get_stroke_width() > 0.5 and f.get_stroke_opacity() > 0.5:
            sk = contrast(_blend(_rgb(f.get_stroke_color()), f.get_stroke_opacity(), bg), bg)
            if sk >= GRAFIKK_KRAV:
                continue  # kanten bærer formen
        k = contrast(_blend(_rgb(f.get_fill_color()), f.get_fill_opacity(), bg), bg)
        if k < GRAFIKK_KRAV:
            farge = ManimColor(f.get_fill_color()).to_hex()
            issues.append(
                Issue(
                    "advarsel",
                    "lav_kontrast_flate",
                    f"{label(f)} har fyll {farge} ({f.get_fill_opacity():.2f}) med kontrast {k:.1f}:1 uten tydelig kant",
                    play,
                    beat,
                    t,
                    [bbox(f)],
                )
            )
    return issues


def dedupe(issues: list[Issue]) -> list[Issue]:
    """Samme problem i flere animasjoner rapporteres én gang (første forekomst), med antall."""
    seen: dict[tuple[str, str], Issue] = {}
    counts: dict[tuple[str, str], int] = {}
    for i in issues:
        key = (i.kind, i.message)
        if key not in seen:
            seen[key] = i
            counts[key] = 0
        counts[key] += 1
    out = []
    for key, i in seen.items():
        if counts[key] > 1:
            i.message += f" (i {counts[key]} animasjoner)"
        out.append(i)
    return out
