"""Run the CAS benchmark corpus through SymPy.

Run it in figurmotor's environment (SymPy 1.14), from the repository root:

    cd figurmotor && uv run python ../scripts/bench/cas/run_sympy.py [options]

Every problem runs in a persistent worker process (warm, like a long-lived tool server) with a fresh
namespace and a cleared SymPy cache. When a problem exceeds the timeout, the worker is killed and
restarted and the problem is recorded as a timeout. Results go to data/bench/cas/sympy.json
(engine "sympy": idiomatic code, variables declared real), or sympy_naive.json with --naive (plain
Symbol('x') without assumptions, and the `sympy_naive` code variants where the corpus has one: plain
solve(), limit() without dir, ...; all other problems use the normal code).

Options:
  --corpus PATH     corpus file (default: scripts/bench/cas/corpus.json)
  --out PATH        output file (default: data/bench/cas/sympy.json or sympy_naive.json)
  --repeat N        passes over the corpus; latency = median over passes (default 3)
  --timeout SEC     per-problem timeout (default 10)
  --only ID[,ID]    run only these problem ids
  --solve           use solve() instead of solveset(..., S.Reals) where the corpus code uses the latter
                    (engine name sympy_solve; variables real)
  --naive           plain symbols + the sympy_naive code variants (engine name sympy_naive)
  --cold N          also measure cold start (python start -> first result) N times (default 5, 0 = skip)
"""
from __future__ import annotations

import argparse
import json
import multiprocessing as mp
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
WARMUP = [
    "result = solveset(x**2-1, x, S.Reals)",
    "result = diff(sin(x)*exp(x), x)",
    "result = limit(sin(x)/x, x, 0)",
    "result = integrate(x*exp(x), x)",
    "result = solveset(x**2-1 > 0, x, S.Reals)",
    "result = simplify((x**2-1)/(x-1))",
]


SOLVESET = re.compile(r"solveset\((.*?), (\w+), S\.Reals\)")


def to_solve(code: str) -> str:
    """The `solve()` variant of a solveset-over-the-reals call (same problem, other SymPy API)."""
    return SOLVESET.sub(r"solve(\1, \2)", code)


def namespace(real: bool) -> dict:
    """Names available to the corpus code. `real=True` declares the variables real (the sensible setup for
    school mathematics); `real=False` is plain `Symbol('x')`, which is what generic SymPy code uses."""
    ns: dict = {}
    exec("from sympy import *", ns)
    for name in "x y z t a b k n h s p q".split():
        ns[name] = ns["Symbol"](name, real=True) if real else ns["Symbol"](name)
    return ns


def worker(conn, real: bool) -> None:
    import sympy
    from sympy.core.cache import clear_cache

    base = namespace(real)
    conn.send(("ready", None))
    while True:
        code = conn.recv()
        if code is None:
            return
        clear_cache()
        ns = dict(base)
        t0 = time.perf_counter()
        try:
            exec(code, ns)
            result = ns["result"]
            text = str(result)
            ms = (time.perf_counter() - t0) * 1000
            try:
                rep = sympy.srepr(result)
            except Exception:  # noqa: BLE001
                rep = None
            conn.send(("ok", {"output": text, "repr": rep, "ms": ms}))
        except BaseException as exc:  # noqa: BLE001
            ms = (time.perf_counter() - t0) * 1000
            conn.send(("error", {"message": f"{type(exc).__name__}: {exc}"[:500], "ms": ms}))


class Engine:
    def __init__(self, real: bool) -> None:
        self.real = real
        self.ctx = mp.get_context("spawn")
        self.proc = None
        self.conn = None
        self.start()

    def start(self) -> None:
        parent, child = self.ctx.Pipe()
        self.proc = self.ctx.Process(target=worker, args=(child, self.real), daemon=True)
        self.proc.start()
        self.conn = parent
        kind, _ = self.conn.recv()
        assert kind == "ready"

    def stop(self) -> None:
        try:
            self.conn.send(None)
        except Exception:  # noqa: BLE001
            pass
        self.proc.join(2)
        if self.proc.is_alive():
            self.proc.kill()

    def run(self, code: str, timeout: float) -> dict:
        self.conn.send(code)
        if self.conn.poll(timeout):
            kind, payload = self.conn.recv()
            return {"status": kind, **payload}
        self.proc.kill()
        self.proc.join()
        self.start()
        for w in WARMUP:
            self.run_quiet(w)
        return {"status": "timeout", "ms": timeout * 1000, "message": f"no result within {timeout:g} s"}

    def run_quiet(self, code: str) -> None:
        self.conn.send(code)
        self.conn.poll(30) and self.conn.recv()


def cold_start(n: int) -> list[dict]:
    """Python process start to first printed SymPy result, wall clock (the environment's python, no uv).

    `wall_ms`: import sympy + one solveset call. `wall_ms_five_features`: the same process also uses
    diff, limit, integrate, an inequality and simplify once (SymPy imports parts of itself lazily, so the
    first use of each feature costs extra).
    """
    first = "from sympy import *; x=symbols('x'); print(solveset(x**2-5*x+6, x, S.Reals))"
    five = first + "; print(diff(sin(x)*exp(x), x), limit(sin(x)/x, x, 0), integrate(x*exp(x), x), solveset(x**2-1 > 0, x, S.Reals), simplify((x**2-1)/(x-1)))"
    runs = []
    for _ in range(n):
        rec = {}
        for key, snippet in (("wall_ms", first), ("wall_ms_five_features", five)):
            t0 = time.perf_counter()
            subprocess.run([sys.executable, "-I", "-c", snippet], capture_output=True, check=True)
            rec[key] = (time.perf_counter() - t0) * 1000
        runs.append(rec)
    return runs


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default=str(ROOT / "scripts/bench/cas/corpus.json"))
    ap.add_argument("--out")
    ap.add_argument("--repeat", type=int, default=3)
    ap.add_argument("--timeout", type=float, default=10)
    ap.add_argument("--only")
    ap.add_argument("--naive", action="store_true")
    ap.add_argument("--solve", action="store_true")
    ap.add_argument("--cold", type=int, default=5)
    args = ap.parse_args()

    import sympy

    engine_name = "sympy_naive" if args.naive else "sympy_solve" if args.solve else "sympy"
    out_path = Path(args.out or ROOT / f"data/bench/cas/{engine_name}.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    corpus = json.loads(Path(args.corpus).read_text())
    only = set(args.only.split(",")) if args.only else None
    problems = []
    for p in corpus:
        if only and p["id"] not in only:
            continue
        code = (p.get("sympy_naive") or p["sympy"]) if args.naive else to_solve(p["sympy"]) if args.solve else p["sympy"]
        problems.append((p["id"], code))

    eng = Engine(real=not args.naive)
    for w in WARMUP:
        eng.run_quiet(w)

    results: dict[str, dict] = {}
    for rep in range(args.repeat):
        for pid, code in problems:
            prev = results.get(pid)
            if prev and prev["status"] == "timeout":
                continue  # do not wait 10 s again
            r = eng.run(code, args.timeout)
            if prev is None:
                results[pid] = {"id": pid, "engine": engine_name, **r, "ms_all": [r["ms"]]}
            else:
                prev["ms_all"].append(r["ms"])
        print(f"pass {rep + 1}/{args.repeat} done", file=sys.stderr)
    eng.stop()
    for r in results.values():
        r["ms"] = statistics.median(r["ms_all"])

    cold = cold_start(args.cold) if args.cold and not (args.naive or args.solve) else []
    doc = {
        "engine": engine_name,
        "version": f"sympy {sympy.__version__}",
        "python": sys.version.split()[0],
        "timeout_s": args.timeout,
        "repeat": args.repeat,
        "cold_start": cold,
        "results": list(results.values()),
    }
    out_path.write_text(json.dumps(doc, indent=1, ensure_ascii=False))
    n_to = sum(r["status"] == "timeout" for r in results.values())
    n_err = sum(r["status"] == "error" for r in results.values())
    print(f"{len(results)} problems, {n_err} errors, {n_to} timeouts -> {out_path}", file=sys.stderr)


if __name__ == "__main__":
    main()
