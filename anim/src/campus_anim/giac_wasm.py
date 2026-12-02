"""Giac through the repository's WebAssembly build, the same Giac the app and the tutor use.

The video engine used to run the `icas` program for every lookup. This module talks to one long-lived
`scripts/cas.ts --serve` process instead (see that file for the JSON-lines protocol): Giac starts once
(~1.6 s) and each request then takes milliseconds. No separate Giac installation is needed; the
WebAssembly file comes from `npm run cas:fetch` (vendor/giac, 19 MB).

Parity with `icas` is checked by tests/test_giac_parity.py against calls recorded with `icas`.
"""

from __future__ import annotations

import atexit
import json
import os
import re
import subprocess
import threading
import xml.etree.ElementTree as ET
from pathlib import Path

ENV_SERVER = "CAMPUS_ANIM_CAS_SERVER"  # optional: command that starts the server (default: tsx scripts/cas.ts --serve)

REPO = Path(__file__).resolve().parents[3]
_SCRIPT = REPO / "scripts" / "cas.ts"
_TSX = REPO / "node_modules" / ".bin" / "tsx"
_WASM = Path(os.environ.get("GIAC_PATH", REPO / "vendor" / "giac" / "giacwasm.js"))


class ServerError(RuntimeError):
    pass


def available() -> bool:
    return bool(os.environ.get(ENV_SERVER)) or (_SCRIPT.exists() and _TSX.exists() and _WASM.exists())


class _Server:
    """One `cas.ts --serve` process per Python process, started on first use."""

    def __init__(self) -> None:
        self._proc: subprocess.Popen[str] | None = None
        self._lock = threading.Lock()
        self._next_id = 0

    def _start(self) -> subprocess.Popen[str]:
        cmd = os.environ.get(ENV_SERVER)
        args = cmd.split() if cmd else [str(_TSX), str(_SCRIPT), "--serve"]
        proc = subprocess.Popen(
            args, cwd=REPO, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True
        )
        ready = proc.stdout.readline() if proc.stdout else ""
        if not ready or not json.loads(ready).get("ready"):
            proc.kill()
            raise ServerError(f"Giac (WebAssembly) startet ikke: {ready.strip() or 'ingen svar'}")
        return proc

    def request(self, payload: dict[str, object]) -> dict[str, object]:
        with self._lock:
            if self._proc is None or self._proc.poll() is not None:
                self._proc = self._start()
            self._next_id += 1
            payload = {"id": self._next_id, **payload}
            assert self._proc.stdin and self._proc.stdout
            self._proc.stdin.write(json.dumps(payload) + "\n")
            self._proc.stdin.flush()
            line = self._proc.stdout.readline()
            if not line:
                self._proc = None
                raise ServerError("Giac (WebAssembly) stoppet uten svar.")
            return json.loads(line)

    def close(self) -> None:
        if self._proc and self._proc.poll() is None:
            if self._proc.stdin:
                self._proc.stdin.close()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None


_server = _Server()
atexit.register(_server.close)


def session(statements: list[str], timeout_s: float) -> list[dict[str, object]]:
    """Run statements in one fresh Giac session. Returns per statement: output, error, messages."""
    reply = _server.request({"statements": statements, "timeoutMs": int(timeout_s * 1000)})
    if not reply.get("ok"):
        raise ServerError(f"{reply.get('error')}: {reply.get('message')}")
    return list(reply["results"])  # type: ignore[arg-type]


# --- step-by-step output -------------------------------------------------------------------------------------------
# The WebAssembly build prints Giac's steps for a browser: each step is a block between \x02 and \x03, with formulas
# as MathML. These functions turn a block into one line of text in Giac syntax, like the `icas` program prints.

_FUNCTIONS = {"sin", "cos", "tan", "ln", "log", "exp", "sqrt", "abs", "arcsin", "arccos", "arctan"}


def _mathml_text(node: ET.Element) -> str:
    tag = node.tag.split("}")[-1]
    kids = list(node)
    if tag in {"mi", "mn", "mo", "mtext"}:
        return (node.text or "").strip()
    if tag == "msup" and len(kids) == 2:
        base, exp = _mathml_text(kids[0]), _mathml_text(kids[1])
        return f"{_group(base)}^{_group(exp)}"
    if tag == "msub" and len(kids) == 2:
        return f"{_mathml_text(kids[0])}_{_mathml_text(kids[1])}"
    if tag == "mfrac" and len(kids) == 2:
        return f"{_group(_mathml_text(kids[0]))}/{_group(_mathml_text(kids[1]))}"
    if tag == "msqrt":
        return f"sqrt({_join(kids)})"
    if tag == "mroot" and len(kids) == 2:
        return f"surd({_mathml_text(kids[0])},{_mathml_text(kids[1])})"
    if tag == "mfenced":
        return f"({_join(kids)})"
    return _join(kids)


def _group(s: str) -> str:
    return s if re.fullmatch(r"[\w.]+|\(.*\)", s) else f"({s})"


def _join(nodes: list[ET.Element]) -> str:
    """Concatenate, writing the implicit multiplication MathML leaves out (2x sin(x) -> 2*x*sin(x))."""
    out = ""
    for node in nodes:
        part = _mathml_text(node)
        if not part:
            continue
        previous_word = re.search(r"([A-Za-z]+)$", out)
        is_function_call = part.startswith("(") and previous_word and previous_word.group(1) in _FUNCTIONS
        if out and re.search(r"[\w)]$", out) and re.match(r"[\w(]", part) and not is_function_call:
            out += "*"
        out += part
    return out


def _math_to_text(match: re.Match[str]) -> str:
    try:
        return _mathml_text(ET.fromstring(match.group(0)))
    except ET.ParseError:
        return re.sub(r"<[^>]+>", "", match.group(0))


def steps_from_messages(messages: list[str]) -> list[str]:
    """Giac's printed steps (MathML blocks) as plain text lines."""
    raw = "\n".join(messages)
    lines = []
    for block in re.findall(r"\x02(.*?)\x03", raw, re.S):
        text = re.sub(r"<math\b.*?</math>", _math_to_text, block, flags=re.S)
        text = re.sub(r"\s+", " ", text).strip()
        text = re.sub(r"\s+([,)'])", r"\1", text)
        text = re.sub(r"\(\s+", "(", text)
        text = re.sub(r"\s*([*^])\s*", r"\1", text)
        if text:
            lines.append(text)
    return lines


# --- LaTeX like Giac 2.0 ---------------------------------------------------------------------------------------------
# The WebAssembly build is Giac 1.9; icas from conda-forge is Giac 2.0. Their LaTeX differs only in form, and the 2.0
# form is the one used in school (2 x, \sin x). These rules were derived from the recorded video calls
# (tests/test_giac_parity.py checks them).

_FUNCS = r"sin|cos|tan|ln|log|exp|arcsin|arccos|arctan"


def _strip_wrapping_parens(s: str) -> str:
    """'(a+b)' -> 'a+b' when the parentheses enclose the whole string."""
    if not (s.startswith("(") and s.endswith(")")):
        return s
    depth = 0
    for i, ch in enumerate(s):
        depth += ch == "("
        depth -= ch == ")"
        if depth == 0 and i < len(s) - 1:
            return s  # closes before the end: "(a)+(b)"
    return s[1:-1]


def _frac_groups(tex: str) -> str:
    """\\frac{(A)}{(B)} -> \\frac{A}{B}, also nested."""
    out, i = [], 0
    while i < len(tex):
        if tex.startswith("\\frac", i):
            out.append("\\frac")
            i += len("\\frac")
            for _ in range(2):
                if i >= len(tex) or tex[i] != "{":
                    break
                depth, j = 0, i
                while j < len(tex):
                    depth += tex[j] == "{"
                    depth -= tex[j] == "}"
                    if depth == 0:
                        break
                    j += 1
                inner = _frac_groups(tex[i + 1 : j])
                out.append("{" + _strip_wrapping_parens(inner) + "}")
                i = j + 1
            continue
        out.append(tex[i])
        i += 1
    return "".join(out)


def tex_like_giac2(tex: str) -> str:
    t = tex.strip()
    if t.startswith("\\{") and t.endswith("\\}"):
        t = "[" + t[2:-2] + "]"
    if t.startswith("[") and t.endswith("]"):
        t = "\\left[" + t[1:-1] + "\\right]"
    t = re.sub(r"(\d)\\cdot\s*(?=[A-Za-z])", r"\1 ", t)
    t = re.sub(rf"\\({_FUNCS})\\left\(([A-Za-z0-9])\\right\)", r"\\\1 \2", t)
    return _frac_groups(t)
