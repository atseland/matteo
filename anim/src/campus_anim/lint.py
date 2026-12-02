"""Statisk sjekk av scene.py før rendering: forbudte API-er (ManimGL, gamle Manim), konvensjoner og beats."""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass
from pathlib import Path

from .brief import Brief


@dataclass
class LintIssue:
    level: str  # "feil" | "advarsel"
    line: int
    message: str


# (regex, nivå, melding). Holdes kort: hver regel skal svare til en feil vi har sett eller som er dokumentert.
RULES: list[tuple[str, str, str]] = [
    (r"\bmanimlib\b", "feil", "manimlib er ManimGL. Bruk `from campus_anim import *` (ManimCE 0.22)."),
    (r"\bShowCreation\b", "feil", "ShowCreation er ManimGL. Bruk Create."),
    (r"\bCONFIG\s*=", "feil", "CONFIG-dict er ManimGL-stil. Bruk argumenter i __init__ eller konstanter."),
    (
        r"\b(GraphScene|InteractiveScene)\b",
        "feil",
        "Finnes ikke i ManimCE. Arv fra CampusScene og bruk Axes.",
    ),
    (r"\b(TexMobject|TextMobject)\b", "feil", "Gammelt API. Bruk MathTex / Tex."),
    (r"\bFadeInFrom(Down|Large)?\b|\bFadeOutAndShift\b", "feil", "Gammelt API. Bruk FadeIn(m, shift=...)."),
    (r"self\.frame\b", "feil", "self.frame er ManimGL. Kameraet styres ikke i 2D-scener."),
    (r"\.get_graph\(", "feil", "get_graph er gammelt. Bruk axes.plot(...)."),
    (r"\b(MathTypst|Typst)\s*\(", "feil", "Motoren bruker LaTeX: MathTex og Tex."),
    (
        r"(?<![\w.])Text\s*\(|\bMarkupText\s*\(|\bParagraph\s*\(",
        "advarsel",
        "Text bruker en annen skrift enn LaTeX. Bruk Tex for tekst så alt ser likt ut.",
    ),
    (
        r"\bconfig\.(background_color|frame_|pixel_)",
        "advarsel",
        "Ikke endre config i scenen; stilen eies av motoren.",
    ),
]


def _scene_classes(tree: ast.Module) -> list[ast.ClassDef]:
    return [n for n in tree.body if isinstance(n, ast.ClassDef)]


def lint_source(src: str, brief: Brief | None = None) -> list[LintIssue]:
    issues: list[LintIssue] = []
    lines = src.splitlines()
    for i, line in enumerate(lines, 1):
        code = line.split("#", 1)[0] if not line.strip().startswith("#") else ""
        for pattern, level, msg in RULES:
            if re.search(pattern, code):
                issues.append(LintIssue(level, i, msg))

    try:
        tree = ast.parse(src)
    except SyntaxError as e:
        return [LintIssue("feil", e.lineno or 0, f"Syntaksfeil: {e.msg}")]

    if not re.search(r"^from campus_anim import \*", src, re.M):
        issues.append(LintIssue("feil", 1, "Scenen må starte med `from campus_anim import *`."))

    classes = _scene_classes(tree)
    scenes = [c for c in classes if any(isinstance(b, ast.Name) and b.id == "CampusScene" for b in c.bases)]
    for c in classes:
        if any(isinstance(b, ast.Name) and b.id in {"Scene", "ThreeDScene"} for b in c.bases):
            issues.append(LintIssue("feil", c.lineno, f"{c.name} arver fra Scene. Arv fra CampusScene."))
    if len(scenes) != 1:
        issues.append(LintIssue("feil", 1, f"Fant {len(scenes)} CampusScene-klasser; det skal være nøyaktig én."))

    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in {"MathTex", "Tex"}:
            for a in node.args:
                if isinstance(a, ast.Constant) and isinstance(a.value, str) and re.search(r"\d\.\d", a.value):
                    issues.append(
                        LintIssue(
                            "advarsel",
                            node.lineno,
                            "Desimalpunktum i formel. Norsk bruker komma: nb(x, d) eller {,}.",
                        )
                    )

    used: list[tuple[str, int]] = []
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "beat"
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            used.append((node.args[0].value, node.lineno))
    if brief is not None:
        ids = [b.id for b in brief.beats]
        for bid, ln in used:
            if bid not in ids:
                issues.append(LintIssue("feil", ln, f"self.beat('{bid}') finnes ikke i briefen ({ids})."))
        for bid in ids:
            if bid not in [u[0] for u in used]:
                issues.append(LintIssue("feil", 1, f"Beat '{bid}' i briefen brukes ikke i scenen."))
        if brief.regning and "self.regn(" not in src:
            issues.append(
                LintIssue(
                    "advarsel",
                    0,
                    "Briefen har `regning`, men scenen bruker ikke self.regn(...). Hent tallene fra Giac, "
                    "ikke skriv dem inn for hånd.",
                )
            )
        for b in brief.beats:
            for t in b.deler:
                if len(t) > 170:
                    issues.append(
                        LintIssue("advarsel", 0, f"Beat '{b.id}': en tekstbit er {len(t)} tegn; hold den under 170.")
                    )
    return issues


def scene_class_name(src: str) -> str | None:
    tree = ast.parse(src)
    for c in _scene_classes(tree):
        if any(isinstance(b, ast.Name) and b.id == "CampusScene" for b in c.bases):
            return c.name
    return None


def lint_file(path: Path, brief: Brief | None = None) -> list[LintIssue]:
    return lint_source(path.read_text(encoding="utf-8"), brief)
