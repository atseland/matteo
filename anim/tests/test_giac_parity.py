"""Parity: the WebAssembly Giac (the default backend) gives the same answers as icas (Giac 2.0) for every Giac
call the videos made. The fixture was recorded with `campus-anim check` on 30 videos and regenerated with icas.

If this fails after updating vendor/giac/giacwasm.js, a new Giac version changed something the videos rely on:
look at the differences before accepting them.
"""

import json
from pathlib import Path

import pytest

from campus_anim import cas, giac_wasm

FIXTURE = Path(__file__).parent / "fixtures" / "giac_parity.jsonl"

pytestmark = pytest.mark.skipif(not giac_wasm.available(), reason="Giac (WebAssembly) mangler: npm run cas:fetch")


def _calls() -> list[dict]:
    lines = FIXTURE.read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines[1:]]


@pytest.fixture(autouse=True)
def _wasm(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(cas.ENV_BACKEND, "wasm")


def test_plain_answers_match_icas() -> None:
    diffs = []
    for call in _calls():
        defs = [tuple(d) for d in call["defs"]]
        got = cas.run(call["items"], defs)
        diffs += [(item, want, have) for item, want, have in zip(call["items"], call["plain"], got, strict=True)
                  if want != have]
    assert diffs == [], f"{len(diffs)} svar avviker, f.eks. {diffs[:5]}"


def test_latex_matches_icas() -> None:
    diffs = []
    for call in _calls():
        defs = [tuple(d) for d in call["defs"]]
        got = cas.run(call["items"], defs, latex=[True] * len(call["items"]))
        diffs += [(item, want, have) for item, want, have in zip(call["items"], call["latex"], got, strict=True)
                  if want != have]
    assert diffs == [], f"{len(diffs)} LaTeX-svar avviker, f.eks. {diffs[:5]}"


def test_steps_are_text_like_icas() -> None:
    lines = cas.steps_text("diff(x^2*sin(x),x)")
    assert lines == [
        "===== Derive x^2*sin(x) with respect to x =====",
        "Derivative of x^2*sin(x), apply product rule: (u*v*...)'=u'*v*...+u*v'*...+...",
        "Derivative of a power: (x^2)'=(2)*(x)'*x^1",
        "Derivative of elementary function sin(x) is cos(x)",
        "Hence derivative of x^2*sin(x) by product rule is 2*x*sin(x)+x^2*cos(x)",
    ]


def test_latex_rules() -> None:
    assert giac_wasm.tex_like_giac2("\\{4\\}") == "\\left[4\\right]"
    assert giac_wasm.tex_like_giac2("2\\cdot x \\sin\\left(x\\right)") == "2 x \\sin x"
    assert giac_wasm.tex_like_giac2("\\frac{(a+1)}{(b)}") == "\\frac{a+1}{b}"
    assert giac_wasm.tex_like_giac2("\\frac{(a)+(b)}{2}") == "\\frac{(a)+(b)}{2}"
    assert giac_wasm.tex_like_giac2("2\\cdot 3") == "2\\cdot 3"
