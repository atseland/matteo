"""Giac (CAS) som regnesannhet: verdier i briefen og kontroll av regnesteg i scenen.

Giac er samme CAS som GeoGebra bruker. Standard er WebAssembly-utgaven i repoet (`giac_wasm.py`), den samme som
appen og veilederen bruker: én prosess som holder seg varm, millisekunder per oppslag. `icas` (Giac som eget program)
kan velges med CAMPUS_ANIM_GIAC_BACKEND=icas. Hvert oppslag er en ny økt, så ingen tilstand lekker mellom kall.

Kontrollen av steg har tre utfall: `ok` (Giac viser at stegene er like), `feil` (Giac finner et motbevis) og
`uavklart` (Giac kan ikke avgjøre). Bare et motbevis gir feil.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from . import giac_wasm

ENV_GIAC = "CAMPUS_ANIM_GIAC"
ENV_BACKEND = "CAMPUS_ANIM_GIAC_BACKEND"  # "wasm" (standard) eller "icas"
_CANDIDATES = [
    Path.home() / ".pixi" / "envs" / "giac" / "bin" / "icas",  # pixi global install -c conda-forge giac
]
TIMEOUT_S = 20
SAMPLE_POINTS = [0.37, 1.73, 2.91, -1.31, 4.7]
RESERVED = {"pi", "e", "i", "inf", "infinity", "undef", "x", "y", "z", "t", "h", "n"}

Defs = Sequence[tuple[str, str]]


class CasError(RuntimeError):
    pass


def giac_path() -> str | None:
    env = os.environ.get(ENV_GIAC)
    if env:
        return env
    for c in _CANDIDATES:
        if c.exists():
            return str(c)
    return shutil.which("icas") or shutil.which("giac")


def backend() -> Literal["wasm", "icas"]:
    """Hvilken Giac som brukes. Standard er WebAssembly; icas bare når det er bedt om."""
    return "icas" if os.environ.get(ENV_BACKEND, "wasm") == "icas" else "wasm"


def giac_available() -> bool:
    return giac_wasm.available() if backend() == "wasm" else giac_path() is not None


ENV_LOGG = "CAMPUS_ANIM_CAS_LOGG"  # sti: hvert kall til run() legges til som én JSON-linje (paritetstesten)


def run(items: Sequence[str], defs: Defs = (), *, latex: Sequence[bool] | None = None) -> list[str]:
    """Regn ut hvert uttrykk i én Giac-økt (defs først, i rekkefølge). Gir resultatene som Giac-strenger.

    latex[k]=True gir LaTeX for uttrykk k. Syntaksfeil gir CasError med uttrykket som feilet.
    """
    latex = list(latex or [False] * len(items))
    logg = os.environ.get(ENV_LOGG)
    try:
        result = _run_wasm(items, defs, latex) if backend() == "wasm" else _run_icas(items, defs, latex)
    except CasError as e:
        if logg:
            _logg(logg, {"items": list(items), "defs": [list(d) for d in defs], "latex": latex, "error": str(e)})
        raise
    if logg:
        _logg(logg, {"items": list(items), "defs": [list(d) for d in defs], "latex": latex, "result": result})
    return result


def _logg(path: str, entry: dict[str, object]) -> None:
    import json

    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def _run_wasm(items: Sequence[str], defs: Defs, latex: Sequence[bool]) -> list[str]:
    statements = [f"{name}:=({expr})" for name, expr in defs]
    origin = [f"{name}: {expr}" for name, expr in defs]
    for expr, lx in zip(items, latex, strict=True):
        statements.append(f"latex({expr})" if lx else f"string({expr})")
        origin.append(expr)
    try:
        results = giac_wasm.session(statements, TIMEOUT_S)
    except giac_wasm.ServerError as e:
        if "timeout" in str(e):
            raise CasError(f"Giac brukte over {TIMEOUT_S} s på: {'; '.join(items)}") from e
        raise CasError(str(e)) from e
    bad = [origin[k] for k, r in enumerate(results) if r.get("error") and "Parse error" in str(r["error"])]
    if bad:
        raise CasError("Giac forstår ikke: " + " | ".join(bad))
    failed = [k for k, r in enumerate(results) if r.get("error")]
    if failed:
        first = results[failed[0]]
        raise CasError(f"Giac ga ikke svar på: {[origin[k] for k in failed]}\n{first['error']}")
    outputs = [_unquote(str(r["output"]).strip()) for r in results[len(defs):]]
    return [giac_wasm.tex_like_giac2(o) if lx else o for o, lx in zip(outputs, latex, strict=True)]


def _run_icas(items: Sequence[str], defs: Defs, latex: Sequence[bool]) -> list[str]:
    exe = giac_path()
    if exe is None:
        raise CasError("Giac mangler. Installer: pixi global install -c conda-forge giac (se anim/README.md).")
    lines: list[str] = []
    origin: dict[int, str] = {}
    for name, expr in defs:
        lines.append(f"{name}:=({expr});")
        origin[len(lines)] = f"{name}: {expr}"
    for k, (expr, lx) in enumerate(zip(items, latex, strict=True)):
        body = f"latex({expr})" if lx else f"string({expr})"
        lines.append(f'print("@@{k}@@"+{body});')
        origin[len(lines)] = expr
    with tempfile.NamedTemporaryFile("w", suffix=".giac", delete=False, encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
        prog = f.name
    try:
        proc = subprocess.run([exe, prog], capture_output=True, text=True, timeout=TIMEOUT_S, cwd=tempfile.gettempdir())
    except subprocess.TimeoutExpired as e:
        raise CasError(f"Giac brukte over {TIMEOUT_S} s på: {'; '.join(items)}") from e
    finally:
        os.unlink(prog)
    out = proc.stdout + proc.stderr
    bad = sorted({int(m.group(1)) for m in re.finditer(r":(\d+): syntax error", out)})
    if bad:
        raise CasError("Giac forstår ikke: " + " | ".join(origin.get(n, f"linje {n}") for n in bad))
    res: dict[int, str] = {}
    for m in re.finditer(r"^@@(\d+)@@(.*)$", out, re.M):
        res[int(m.group(1))] = _unquote(m.group(2).strip())
    missing = [items[k] for k in range(len(items)) if k not in res]
    if missing:
        raise CasError(f"Giac ga ikke svar på: {missing}\n{out[-500:]}")
    return [res[k] for k in range(len(items))]


def _unquote(s: str) -> str:
    return s[1:-1] if len(s) >= 2 and s[0] == s[-1] == '"' else s


def one(expr: str, defs: Defs = ()) -> str:
    return run([expr], defs)[0]


# --- tall ---------------------------------------------------------------------------------------------------------
def to_float(s: str) -> float | None:
    """Giac-tall til float. None for undef, infinity, komplekse tall og symboler."""
    s = s.strip()
    if s in {"undef", "infinity", "+infinity", "-infinity", ""} or re.search(r"[a-zA-Z_]", s.replace("e", "")):
        return None
    try:
        v = float(s)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def parse_list(s: str) -> list[str] | None:
    """'list[1,2]' eller '[1,2]' -> ['1','2']. Ikke nøstet."""
    m = re.fullmatch(r"(?:list)?\[(.*)\]", s.strip(), re.S)
    if not m:
        return None
    inner = m.group(1).strip()
    return [p.strip() for p in inner.split(",")] if inner else []


@dataclass(frozen=True)
class Value:
    navn: str
    giac: str
    eksakt: str
    tall: float | list[float] | None

    def as_float(self) -> float:
        if not isinstance(self.tall, float):
            raise CasError(f"'{self.navn}' er ikke ett tall: {self.eksakt}")
        return self.tall

    def as_list(self) -> list[float]:
        if not isinstance(self.tall, list):
            raise CasError(f"'{self.navn}' er ikke en liste: {self.eksakt}")
        return self.tall


def evaluate(entries: Sequence[tuple[str, str]]) -> dict[str, Value]:
    """Regn ut briefens regning i rekkefølge. Senere navn kan bruke tidligere."""
    if not entries:
        return {}
    names = [n for n, _ in entries]
    items = [n for n in names] + [f"evalf({n},15)" for n in names]
    out = run(items, entries)
    vals: dict[str, Value] = {}
    for k, (name, expr) in enumerate(entries):
        exact, num = out[k], out[len(names) + k]
        lst = parse_list(num)
        tall: float | list[float] | None
        if lst is not None:
            floats = [to_float(p) for p in lst]
            tall = None if any(f is None for f in floats) else [f for f in floats if f is not None]
        else:
            tall = to_float(num)
        vals[name] = Value(name, expr, exact, tall)
    return vals


def close(a: float, b: float, tol: float = 0.0) -> bool:
    return abs(a - b) <= max(tol, 1e-9 * max(1.0, abs(a), abs(b)))


# --- kontroll av regnesteg ------------------------------------------------------------------------------------------
Status = Literal["ok", "feil", "uavklart", "unntak"]


@dataclass(frozen=True)
class StepCheck:
    status: Status
    detail: str


def _top_level(s: str) -> str:
    """Erstatt alt inni parenteser og klammer med mellomrom, så bare tegn på øverste nivå blir synlige."""
    out, depth = [], 0
    for ch in s:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        out.append(ch if depth == 0 and ch not in ")]}" else " ")
    return "".join(out)


def _split_top(s: str, pattern: str) -> list[str]:
    """Del s på pattern, men bare der pattern står på øverste nivå (ikke inni et kall som subst(f,x=3))."""
    top = _top_level(s)
    parts, start = [], 0
    for m in re.finditer(pattern, top):
        parts.append(s[start : m.start()])
        start = m.end()
    parts.append(s[start:])
    return [p.strip() for p in parts]


_REL = re.compile(r"(<=|>=|<|>|≤|≥)")
_EQ = r"(?<![<>=!:])=(?!=)"


def _as_zero_form(s: str) -> tuple[str, str] | None:
    """'L=R' -> ('likning', '(L)-(R)'); 'x=a or x=b' -> ('likning', '((x)-(a))*((x)-(b))'); ellers None."""
    if _REL.search(_top_level(s)):
        return ("ulikhet", s)
    parts = _split_top(s, r"\s+or\s+|∨")
    forms = []
    for p in parts:
        sides = _split_top(p, _EQ)
        if len(sides) != 2:
            if len(parts) == 1 and len(sides) == 1:
                return None
            return ("ukjent", s)
        forms.append(f"(({sides[0]})-({sides[1]}))")
    return ("likning", "*".join(forms))


def _free_vars(exprs: Sequence[str], defs: Defs) -> list[str]:
    known = {n for n, _ in defs}
    out = run([f"lname({e})" for e in exprs], defs)
    names: list[str] = []
    for s in out:
        for v in parse_list(s) or []:
            if v and v not in known and v not in names:
                names.append(v)
    return names


def _numeric_diff(a: str, b: str, vs: list[str], defs: Defs, tol: float) -> StepCheck:
    """Sett inn prøvepunkter. Et punkt der begge er reelle og ulike er et motbevis."""
    items = []
    points = []
    for k in range(len(SAMPLE_POINTS)):
        vals = [SAMPLE_POINTS[(k + j) % len(SAMPLE_POINTS)] for j in range(len(vs))]
        points.append(vals)
        sub = f"[{','.join(vs)}],[{','.join(map(str, vals))}]" if vs else None
        for e in (a, b):
            items.append(f"evalf(subst({e},{sub}),15)" if sub else f"evalf({e},15)")
        if not vs:
            break
    out = run(items, defs)
    agree = 0
    for k, vals in enumerate(points):
        va, vb = to_float(out[2 * k]), to_float(out[2 * k + 1])
        if va is None or vb is None:
            continue
        if not close(va, vb, tol):
            at = ", ".join(f"{v}={x}" for v, x in zip(vs, vals, strict=True))
            where = f" for {at}" if at else ""
            return StepCheck("feil", f"ulike verdier{where}: {_fmt(va)} mot {_fmt(vb)}")
        agree += 1
    if agree == 0:
        return StepCheck("uavklart", "Giac fikk ingen reelle verdier å sammenligne")
    return StepCheck("ok", "like i alle prøvepunkter" if vs else "like tall")


def _fmt(v: float) -> str:
    return f"{v:.10g}"


def compare(prev: str, new: str, defs: Defs = (), *, tol: float = 0.0) -> StepCheck:
    """Er `new` en gyldig omforming av `prev`? Uttrykk må være like, likninger må ha samme løsninger."""
    fp, fn = _as_zero_form(prev), _as_zero_form(new)
    if (fp is None) != (fn is None):
        return StepCheck("uavklart", "det ene steget er en likning, det andre et uttrykk")
    if fp is None or fn is None:
        if one(f"simplify(({prev})-({new}))", defs) == "0":
            return StepCheck("ok", "Giac forenkler differansen til 0")
        return _numeric_diff(prev, new, _free_vars([prev, new], defs), defs, tol)
    if fp[0] != "likning" or fn[0] != "likning":
        return StepCheck("uavklart", "ulikheter og blandede utsagn sjekkes ikke ennå")
    a, b = fp[1], fn[1]
    diff0, ratio = run([f"simplify(({a})-({b}))", f"simplify(({a})/({b}))"], defs)
    if diff0 == "0":
        return StepCheck("ok", "samme likning")
    vs = _free_vars([a, b], defs)
    if ratio not in {"0", "undef", "infinity"} and not _free_vars([ratio], defs):
        return StepCheck("ok", f"samme likning ganget med {ratio}")
    if len(vs) != 1:
        return StepCheck("uavklart", f"likning med {len(vs)} ukjente: {vs}")
    v = vs[0]
    sa, sb = run([f"evalf(solve(({a})=0,{v}),15)", f"evalf(solve(({b})=0,{v}),15)"], defs)
    la, lb = parse_list(sa), parse_list(sb)
    if la is None or lb is None:
        return StepCheck("uavklart", f"Giac løste ikke likningene: {sa} / {sb}")
    ra = [x for x in (to_float(s) for s in la) if x is not None]
    rb = [x for x in (to_float(s) for s in lb) if x is not None]
    if _same_set(ra, rb, tol):
        return StepCheck("ok", f"samme løsninger: {v} = {_fmt_set(ra)}")
    # Løsningene er ulike ifølge solve. Sjekk med innsetting før vi kaller det feil (solve kan gi for få).
    checks = [(x, b) for x in ra if not _contains(rb, x, tol)] + [(x, a) for x in rb if not _contains(ra, x, tol)]
    vals = run([f"evalf(subst({f},{v}={x!r}),15)" for x, f in checks], defs)
    for (x, f), val in zip(checks, vals, strict=True):
        fv = to_float(val)
        if fv is not None and abs(fv) > max(1e-6, tol):
            which = "forrige steg, men ikke det nye" if f == b else "det nye steget, men ikke det forrige"
            return StepCheck("feil", f"{v} = {_fmt(x)} løser {which} (løsninger {_fmt_set(ra)} mot {_fmt_set(rb)})")
    return StepCheck(
        "uavklart", f"løsningene ser ulike ut ({_fmt_set(ra)} mot {_fmt_set(rb)}), men innsetting avgjør ikke"
    )


def check_claim(stmt: str, defs: Defs = (), *, tol: float = 0.0) -> StepCheck | None:
    """Et lukket utsagn uten ukjente ('limit(h+2,h,0)=2', '2*3-4=2') kan sjekkes alene. None hvis ikke lukket."""
    form = _as_zero_form(stmt)
    sides = _split_top(stmt, _EQ)
    if form is None or form[0] != "likning" or len(sides) != 2 or len(_split_top(stmt, r"\s+or\s+")) > 1:
        return None
    lhs, rhs = sides
    if _free_vars([lhs, rhs], defs):
        return None
    return _numeric_diff(lhs, rhs, [], defs, tol)


def _contains(xs: list[float], x: float, tol: float) -> bool:
    return any(close(x, y, tol) for y in xs)


def _same_set(a: list[float], b: list[float], tol: float) -> bool:
    return all(_contains(b, x, tol) for x in a) and all(_contains(a, x, tol) for x in b)


def _fmt_set(xs: list[float]) -> str:
    return "{" + ", ".join(_fmt(x) for x in sorted(xs)) + "}" if xs else "∅"


# --- tall i LaTeX mot tall i Giac ---------------------------------------------------------------------------------
_NUM = re.compile(r"\d+(?:\.\d+)?")


def numbers_in_tex(tex: str) -> set[float]:
    s = tex.replace("{{", " ").replace("}}", " ").replace("{,}", ".")
    s = re.sub(r"(?<=\d)\\[,;: ](?=\d)", "", s)  # tusenskille 250\,000
    s = re.sub(r"\\[a-zA-Z]+", " ", s)
    return {float(n) for n in _NUM.findall(s)}


def numbers_in_giac(expr: str) -> set[float]:
    s = re.sub(r"[A-Za-z_][A-Za-z_0-9]*", " ", expr)  # navn som x1 eller a_2 telles ikke
    return {float(n) for n in _NUM.findall(s)}


def tex_from_giac(expr: str, defs: Defs = ()) -> str:
    """LaTeX fra Giac med norsk desimalkomma."""
    tex = run([expr], defs, latex=[True])[0]
    return re.sub(r"(?<=\d)\.(?=\d)", "{,}", tex)


def steps_text(expr: str) -> list[str]:
    """Giacs egne mellomsteg (engelsk) for derivasjon og integrasjon. Tom liste når Giac ikke har steg."""
    if backend() == "wasm":
        try:
            results = giac_wasm.session(["step_infolevel:=1", expr], TIMEOUT_S)
        except giac_wasm.ServerError as e:
            raise CasError(str(e)) from e
        return giac_wasm.steps_from_messages([str(m) for m in results[1]["messages"]])  # type: ignore[union-attr]
    exe = giac_path()
    if exe is None:
        raise CasError("Giac mangler.")
    with tempfile.NamedTemporaryFile("w", suffix=".giac", delete=False, encoding="utf-8") as f:
        f.write(f"step_infolevel:=1;\n{expr};\n")
        prog = f.name
    try:
        proc = subprocess.run([exe, prog], capture_output=True, text=True, timeout=TIMEOUT_S, cwd=tempfile.gettempdir())
    finally:
        os.unlink(prog)
    noise = re.compile(r"^(//|Added \d+ synonyms)")
    return [ln.strip() for ln in proc.stderr.splitlines() if ln.strip() and not noise.match(ln.strip())]
