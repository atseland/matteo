"""campus-anim: new, check, render.

Alle kommandoer tar en videomappe (anim/videos/<id>) eller bare id-en.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import yaml
from pydantic import ValidationError

from . import cas
from .brief import TEMPLATE, Brief, load_brief
from .env import ENV_RAPPORT, ensure_tex_on_path, tex_available
from .lint import lint_file, scene_class_name

ROOT = Path(__file__).resolve().parents[2]  # anim/
VIDEOS = ROOT / "videos"

SCENE_TEMPLATE = """from campus_anim import *


class {cls}(CampusScene):
    def construct(self):
        self.show_title()

        with self.beat("intro"):
            pass  # self.play(...)

        with self.beat("steg1"):
            pass
"""


def _resolve(target: str) -> Path:
    p = Path(target)
    if p.is_dir():
        return p.resolve()
    if (VIDEOS / target).is_dir():
        return VIDEOS / target
    sys.exit(f"Fant ikke videomappen: {target} (let i {VIDEOS})")


def _camel(slug: str) -> str:
    return "".join(part.capitalize() for part in slug.replace("_", "-").split("-")) or "Video"


def cmd_new(args: argparse.Namespace) -> int:
    d = VIDEOS / args.id
    if d.exists():
        sys.exit(f"Finnes allerede: {d}")
    d.mkdir(parents=True)
    (d / "brief.yaml").write_text(TEMPLATE.format(id=args.id, kurs=args.kurs, familie=args.familie), "utf-8")
    (d / "scene.py").write_text(SCENE_TEMPLATE.format(cls=_camel(args.id)), "utf-8")
    print(f"Laget {d}/brief.yaml og scene.py")
    return 0


def _manim(video_dir: Path, quality: str, extra_env: dict[str, str]) -> tuple[int, float, str]:
    scene = video_dir / "scene.py"
    cls = scene_class_name(scene.read_text("utf-8"))
    if cls is None:
        return 1, 0.0, "Fant ingen CampusScene-klasse i scene.py"
    env = {**os.environ, "CAMPUS_ANIM_BRIEF": str(video_dir / "brief.yaml"), **extra_env}
    cmd = [
        sys.executable,
        "-m",
        "manim",
        "render",
        quality,
        "--disable_caching",
        "--media_dir",
        str(video_dir / ".media"),
        "-o",
        video_dir.name,
        str(scene),
        cls,
    ]
    t0 = time.time()
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True, cwd=video_dir)
    out = proc.stdout + proc.stderr
    return proc.returncode, time.time() - t0, out


def _tail_error(out: str, video_dir: Path | None = None, n: int = 40) -> str:
    lines = [ln for ln in out.splitlines() if ln.strip()]
    msg = "\n".join(lines[-n:])
    if video_dir is not None and "latex error" in out.lower():
        logs = sorted((video_dir / ".media").rglob("*.log"), key=lambda p: p.stat().st_mtime)
        if logs:
            log = logs[-1].read_text("utf-8", errors="replace")
            errs = [ln for ln in log.splitlines() if ln.startswith("!")][:3]
            tex = logs[-1].with_suffix(".tex")
            body = tex.read_text("utf-8", errors="replace") if tex.exists() else ""
            m = re.search(r"\\begin\{center\}(.*)\\end\{center\}", body, re.S)
            src = (m.group(1) if m else body[-400:]).strip()
            msg += (
                "\n\nLATEX-FEIL: "
                + " | ".join(errs)
                + f"\nI denne teksten:\n{src[:500]}"
                + "\nVanlige årsaker: % & # _ uten backslash i tekstmodus, ubalanserte { }, eller matte uten $...$."
            )
    return msg


_USES_CAS = re.compile(r"self\.(steg|regn|cas)\(")


def _check_regning(brief: Brief, scene_src: str) -> bool:
    """Regn ut briefens regning med Giac og sammenlign med forventet. Skriver tabell. False ved feil."""
    if not brief.regning and not _USES_CAS.search(scene_src):
        return True
    if not cas.giac_available():
        print(
            "FEIL: Giac mangler, men briefen eller scenen bruker Giac. "
            "Installer: pixi global install -c conda-forge giac"
        )
        return False
    try:
        values = cas.evaluate([(r.navn, r.giac) for r in brief.regning])
    except cas.CasError as e:
        print(f"FEIL i briefens regning: {e}")
        return False
    ok = True
    if values:
        print("Regning (Giac):")
    for r in brief.regning:
        v = values[r.navn]
        problem = _expected_problem(v, r.forventet, r.toleranse)
        mark = "FEIL" if problem else "ok"
        print(f"  [{mark}] {r.navn} = {v.eksakt}" + (f"  ({problem})" if problem else ""))
        ok = ok and problem is None
    return ok


def _expected_problem(v: cas.Value, expected: float | list[float] | None, tol: float) -> str | None:
    if v.tall is None:
        return "Giac ga ikke et reelt tall"
    if expected is None:
        return None
    if isinstance(expected, list) != isinstance(v.tall, list):
        return f"forventet {'liste' if isinstance(expected, list) else 'ett tall'}"
    got = v.tall if isinstance(v.tall, list) else [v.tall]
    exp = expected if isinstance(expected, list) else [expected]
    if len(got) != len(exp):
        return f"forventet {len(exp)} tall, Giac ga {len(got)}"
    bad = [(e, g) for e, g in zip(exp, got, strict=True) if not cas.close(e, g, tol)]
    if bad:
        return "forventet " + ", ".join(f"{e:g} men fikk {g:.6g}" for e, g in bad) + f" (toleranse {tol:g})"
    return None


def cmd_cas(args: argparse.Namespace) -> int:
    """Regn ut et uttrykk med Giac: eksakt svar, desimal, LaTeX og (for diff/integrate) Giacs egne steg."""
    defs: list[tuple[str, str]] = []
    if args.video:
        brief = load_brief(_resolve(args.video) / "brief.yaml")
        defs = [(r.navn, r.giac) for r in brief.regning]
    try:
        exact, simple, num = cas.run([args.uttrykk, f"simplify({args.uttrykk})", f"evalf({args.uttrykk},15)"], defs)
        tex = cas.tex_from_giac(args.uttrykk, defs)
    except cas.CasError as e:
        print(f"FEIL: {e}")
        return 1
    print(f"eksakt:    {exact}\nforenklet: {simple}\ndesimal:   {num}\nlatex:     {tex}")
    if args.steg:
        steps = cas.steps_text(args.uttrykk)
        print("steg (Giac, engelsk):" if steps else "Giac har ingen steg for dette uttrykket.")
        for ln in steps:
            print(f"  {ln}")
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    d = _resolve(args.target)
    ensure_tex_on_path()
    if not tex_available():
        print("FEIL: LaTeX mangler. Installer TinyTeX (se anim/README.md).")
        return 2
    try:
        brief = load_brief(d / "brief.yaml")
    except (ValidationError, FileNotFoundError, yaml.YAMLError) as e:
        print(f"FEIL i brief.yaml:\n{e}")
        return 1
    if not _check_regning(brief, (d / "scene.py").read_text("utf-8")):
        return 1
    lint = lint_file(d / "scene.py", brief)
    errs = [i for i in lint if i.level == "feil"]
    for i in lint:
        print(f"[lint {i.level}] linje {i.line}: {i.message}")
    if errs:
        print(f"\n{len(errs)} lint-feil. Rett dem før rendering.")
        return 1

    check_dir = d / "check"
    shutil.rmtree(check_dir, ignore_errors=True)
    check_dir.mkdir()
    code, secs, out = _manim(d, "-ql", {"CAMPUS_ANIM_CHECK_DIR": str(check_dir)})
    if code != 0:
        print(f"Rendering feilet etter {secs:.1f} s:\n{_tail_error(out, d)}")
        return 1
    report = json.loads((check_dir / "rapport.json").read_text("utf-8"))
    funn = report["funn"]
    n_err = sum(1 for f in funn if f["level"] == "feil")
    n_warn = len(funn) - n_err
    print(f"Render: {secs:.1f} s. Video: {report['varighet_s']} s, {report['animasjoner']} animasjoner.")
    for f in funn:
        where = f"#{f['play']} {f['beat'] or ''}".strip() if f["play"] else "hele videoen"
        print(f"[{f['level']}] {where}: {f['message']}")
    c = report.get("cas", {})
    st = c.get("steg", {})
    if c.get("verdier") or any(st.values()):
        print(
            f"Giac: {c.get('verdier', 0)} verdier, regnesteg: {st.get('ok', 0)} ok, {st.get('feil', 0)} feil, "
            f"{st.get('uavklart', 0)} uavklart, {st.get('unntak', 0)} unntak, {st.get('start', 0)} kjedestart."
        )
    print(f"\n{n_err} feil, {n_warn} advarsler.")
    print("Kontaktark (se på dem):")
    for p in report["kontaktark"]:
        print(f"  {p}")
    return 1 if n_err else 0


def cmd_render(args: argparse.Namespace) -> int:
    d = _resolve(args.target)
    ensure_tex_on_path()
    quality = {"utkast": "-ql", "full": "-qh"}[args.kvalitet]
    # Tidsrapporten kommer fra samme render som mp4-en (out/rapport.json), ikke fra check (T14, C-F1).
    code, secs, out = _manim(d, quality, {ENV_RAPPORT: str(d / ".media" / "rapport.json")})
    if code != 0:
        print(f"Rendering feilet etter {secs:.1f} s:\n{_tail_error(out, d)}")
        return 1
    mp4s = sorted((d / ".media").rglob(f"{d.name}.mp4"), key=lambda p: p.stat().st_mtime)
    if not mp4s:
        print("Fant ikke videofilen etter rendering.")
        return 1
    (d / "out").mkdir(exist_ok=True)
    dest = d / "out" / f"{d.name}{'' if args.kvalitet == 'full' else '-utkast'}.mp4"
    shutil.copy2(mp4s[-1], dest)
    if args.kvalitet == "full":
        shutil.copy2(d / ".media" / "rapport.json", d / "out" / "rapport.json")
    print(f"Ferdig på {secs:.1f} s: {dest}")
    return 0


def cmd_tale(args: argparse.Namespace) -> int:
    """Lag lydklippene (hurtiglageret) og skriv taletekst, lengde og ord/s. --bit beat:nr lager bare én bit."""
    from . import tale

    d = _resolve(args.target)
    brief = load_brief(d / "brief.yaml")
    ord_sum = sek_sum = 0.0
    for b in brief.beats:
        for i in range(len(b.deler)):
            if args.bit and args.bit != f"{b.id}:{i + 1}":
                continue
            tekst = b.taletekst(i)
            k = tale.klipp(d / "tale", tekst)
            ord_sum += k.ord
            sek_sum += k.varighet_s
            print(f"{b.id}:{i + 1}  {k.varighet_s:5.2f} s  {k.ord / k.varighet_s:4.2f} ord/s  {tekst}")
            print(f"    {k.wav}")
    if sek_sum:
        print(f"Sum: {ord_sum:.0f} ord, {sek_sum:.1f} s, {ord_sum / sek_sum:.2f} ord/s")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="campus-anim", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="lag ny videomappe med brief- og scenemal")
    n.add_argument("id")
    n.add_argument("--kurs", default="1T")
    n.add_argument("--familie", default="A", choices=list("ABCDEF"))
    n.set_defaults(fn=cmd_new)
    c = sub.add_parser("check", help="valider brief, lint, render utkast med layoutsjekk og kontaktark")
    c.add_argument("target")
    c.set_defaults(fn=cmd_check)
    r = sub.add_parser("render", help="render video til <mappe>/out/")
    r.add_argument("target")
    r.add_argument("--kvalitet", choices=["utkast", "full"], default="full")
    r.set_defaults(fn=cmd_render)
    t = sub.add_parser("tale", help="lag lydklippene til en video med tale (ElevenLabs) og mål tempoet")
    t.add_argument("target")
    t.add_argument("--bit", help="bare én tekstbit, f.eks. gange:2")
    t.set_defaults(fn=cmd_tale)
    k = sub.add_parser("cas", help="regn ut et uttrykk med Giac (eksakt, desimal, LaTeX, steg)")
    k.add_argument("uttrykk")
    k.add_argument("--steg", action="store_true", help="vis Giacs mellomsteg (derivasjon, integrasjon)")
    k.add_argument("--video", help="bruk navnene fra denne videoens regning")
    k.set_defaults(fn=cmd_cas)
    args = p.parse_args(argv)
    return int(args.fn(args))


if __name__ == "__main__":
    raise SystemExit(main())
