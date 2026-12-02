"""Sjekker palett.json: kontrast mot bakgrunnen og avstand mellom rollene ved normalt syn og fargeblindhet.

Kjør: uv run --with colorspacious --with numpy python palett/sjekk.py
Kontrast etter WCAG 2.x. Avstand er ΔE i CAM02-UCS, med simulert deutan, protan og tritan (colorspacious, 100 %).
"""

import itertools
import json
from pathlib import Path

import numpy as np
from colorspacious import cspace_convert, deltaE

P = json.loads((Path(__file__).parent / "palett.json").read_text(encoding="utf-8"))
P = {k: v for k, v in P.items() if not k.startswith("_")}
SIM = {
    "normal": None,
    "deutan": {"name": "sRGB1+CVD", "cvd_type": "deuteranomaly", "severity": 100},
    "protan": {"name": "sRGB1+CVD", "cvd_type": "protanomaly", "severity": 100},
    "tritan": {"name": "sRGB1+CVD", "cvd_type": "tritanomaly", "severity": 100},
}


def rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) for i in (0, 2, 4)]) / 255


def lum(c: np.ndarray) -> float:
    c = np.where(c <= 0.03928, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])


def kontrast(a: str, b: str) -> float:
    la, lb = lum(rgb(a)), lum(rgb(b))
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


bg = P.pop("BG")
print("Kontrast mot bakgrunnen:")
for rolle, h in P.items():
    print(f"  {rolle:10s} {h}  {kontrast(h, bg):5.2f}")
print("\nSvakeste par (ΔE, laveste av normal, deutan og protan):")
par = []
for a, b in itertools.combinations([r for r in P if r not in ("TEXT", "MUTED")], 2):
    d = {}
    for navn, s in SIM.items():
        ca, cb = rgb(P[a]), rgb(P[b])
        if s:
            ca, cb = (np.clip(cspace_convert(c, s, "sRGB1"), 0, 1) for c in (ca, cb))
        d[navn] = float(deltaE(ca, cb, input_space="sRGB1", uniform_space="CAM02-UCS"))
    par.append((min(d["normal"], d["deutan"], d["protan"]), a, b, d))
for m, a, b, d in sorted(par)[:8]:
    print(f"  {a:9s}/{b:9s} {m:5.1f}   " + "  ".join(f"{k} {v:4.1f}" for k, v in d.items()))
