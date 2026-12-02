"""Grade the CAS benchmark results and write data/bench/cas/results.json and REPORT.md.

Run it in figurmotor's environment (SymPy), from the repository root:

    cd figurmotor && uv run python ../scripts/bench/cas/grade.py [--verify-corpus] [--dir DIR]

Inputs (in data/bench/cas/): giac.json, sympy.json, sympy_naive.json (optional), NOTES.md (optional,
hand-written analysis that is appended to the report).

Verdicts per problem and engine:
  correct     the answer is right and usable
  partial     right in part: extra or missing roots, complex roots when reals were asked, wrong endpoint,
              unsigned infinity instead of "does not exist", one list element wrong
  incorrect   wrong answer (including a value where the limit does not exist)
  unhelpful   mathematically right but not usable by a tutor: decimal instead of exact, huge or
              unsimplified expression, cryptic output ([x] for "all reals"), root objects
  error       the engine reported an error or could not solve (ConditionSet, unevaluated)
  timeout     no result within the time limit

Expected answers are given in the corpus as exact SymPy expressions. Engine output is parsed
(SymPy via srepr, Giac via a small parser) and compared numerically / by set equality / by sampling
(intervals, expressions), never by string comparison.

--verify-corpus checks the expected answers of the corpus against independent numeric computations
(numpy / mpmath: root scans, finite differences, quadrature, one-sided sequences), not against a CAS.
"""
from __future__ import annotations

import argparse
import ast
import json
import math
import re
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

import sympy as sp
from sympy.calculus.accumulationbounds import AccumulationBounds
from sympy.parsing.sympy_parser import parse_expr, standard_transformations

ROOT = Path(__file__).resolve().parents[3]
VERDICTS = ["correct", "partial", "incorrect", "unhelpful", "error", "timeout"]
x = sp.Symbol("x")
SYMS = {n: sp.Symbol(n) for n in "x y z t a b k n h s p q".split()}
NS = {**{k: v for k, v in vars(sp).items() if not k.startswith("_")}, **SYMS}
TR = standard_transformations


def ev(text: str):
    """Evaluate an exact expected-answer string (SymPy syntax, integer division is exact)."""
    return parse_expr(text, local_dict=NS, transformations=TR)


# ----------------------------------------------------------------------------------------------
# Parsing engine output
# ----------------------------------------------------------------------------------------------
GIAC_LOCAL = {**NS, "ln": sp.log, "Abs": sp.Abs, "abs": sp.Abs, "e": sp.E}


def split_top(s: str) -> list[str]:
    parts, depth, cur = [], 0, []
    for ch in s:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    if "".join(cur).strip() or parts:
        parts.append("".join(cur))
    return [p.strip() for p in parts]


def giac_expr(s: str):
    s = s.strip()
    m = re.match(r"^([^=<>\[\],]+?)=\s*-?\d+(\.\d+)?(e-?\d+)?$", s)  # Giac appends "=0.5" to exact results
    if m:
        s = m.group(1)
    s = s.replace("^", "**")
    s = re.sub(r"\+\s*infinity", "oo", s)
    s = re.sub(r"-\s*infinity", "-oo", s)
    s = re.sub(r"\binfinity\b", "zoo", s)
    s = re.sub(r"\binf\b", "oo", s)
    s = re.sub(r"\bundef\b", "nan", s)
    s = re.sub(r"\bi\b", "I", s)
    s = re.sub(r"\babs\(", "Abs(", s)
    s = re.sub(r"\bln\(", "log(", s)
    return parse_expr(s, local_dict=GIAC_LOCAL, transformations=TR, evaluate=False)


def _conv(node) -> object:
    if isinstance(node, ast.BoolOp):
        parts = [_conv(v) for v in node.values]
        return sp.And(*parts) if isinstance(node.op, ast.And) else sp.Or(*parts)
    if isinstance(node, ast.Compare):
        ops = {ast.Lt: sp.Lt, ast.LtE: sp.Le, ast.Gt: sp.Gt, ast.GtE: sp.Ge, ast.Eq: sp.Eq, ast.NotEq: sp.Ne}
        terms = [node.left, *node.comparators]
        rels = [ops[type(o)](giac_expr(ast.unparse(a)), giac_expr(ast.unparse(b)), evaluate=False)
                for o, a, b in zip(node.ops, terms, terms[1:])]
        return rels[0] if len(rels) == 1 else sp.And(*rels)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
        return sp.Not(_conv(node.operand))
    return giac_expr(ast.unparse(node))


def giac_item(text: str):
    """A list item of Giac output: relation, number, symbol or nested list."""
    text = text.strip()
    if text.startswith("[") and text.endswith("]"):
        return giac_parse(text)
    if re.search(r"[<>]|\band\b|\bor\b|&&|\|\|", text):
        t = text.replace("&&", " and ").replace("||", " or ").replace("^", "**")
        return _conv(ast.parse(t, mode="eval").body)
    return giac_expr(text)


def giac_parse(text: str):
    text = text.strip()
    if text.startswith("[") and text.endswith("]"):
        inner = text[1:-1].strip()
        return [] if not inner else [giac_item(p) for p in split_top(inner)]
    return giac_item(text)


def plain_symbols(obj):
    """Drop symbol assumptions (x declared real in the runner) so that results compare with the plain x."""
    if isinstance(obj, (list, tuple)):
        return type(obj)(plain_symbols(o) for o in obj)
    if isinstance(obj, dict):
        return {plain_symbols(k): plain_symbols(v) for k, v in obj.items()}
    if isinstance(obj, sp.Basic):
        syms = obj.atoms(sp.Symbol)
        return obj.xreplace({s: sp.Symbol(s.name) for s in syms if s.assumptions0 != sp.Symbol(s.name).assumptions0})
    return obj


def parse_output(engine: str, rec: dict):
    if engine.startswith("sympy"):
        rep = rec.get("repr")
        if rep is None:
            raise ValueError("no srepr")
        obj = eval(rep, {"__builtins__": {}}, {**vars(sp), "AccumulationBounds": AccumulationBounds})  # noqa: S307 - our own runner's srepr
        return plain_symbols(obj)
    return giac_parse(rec["output"])


# ----------------------------------------------------------------------------------------------
# Numeric helpers
# ----------------------------------------------------------------------------------------------
def kind_val(e):
    """Classify an expression: ('num', complex|float) | 'pinf' | 'ninf' | 'zoo' | 'nan' | 'accum' | 'sym'."""
    if isinstance(e, (bool, sp.logic.boolalg.BooleanAtom)):
        return ("bool", bool(e))
    if e == sp.oo:
        return ("pinf", None)
    if e == -sp.oo:
        return ("ninf", None)
    if e == sp.zoo:
        return ("zoo", None)
    if e is sp.nan or e == sp.nan:
        return ("nan", None)
    if isinstance(e, AccumulationBounds):
        return ("accum", None)
    try:
        if e.free_symbols:
            return ("sym", None)
        if e.has(sp.zoo) or e.has(sp.nan):
            return ("nan", None)
        if e.has(sp.oo, -sp.oo):
            return ("sym", None)
        v = complex(sp.N(e, 30))
    except Exception:  # noqa: BLE001
        return ("sym", None)
    if abs(v.imag) > 1e-12 * max(1.0, abs(v.real)):
        return ("complex", v)
    return ("num", v.real)


def close(a: float, b: float, tol: float) -> bool:
    return abs(a - b) <= tol * max(1.0, abs(b))


def ops(e) -> int:
    try:
        return int(sp.count_ops(e))
    except Exception:  # noqa: BLE001
        return 0


def has_float(e) -> bool:
    try:
        return bool(e.has(sp.Float))
    except Exception:  # noqa: BLE001
        return False


def items_of(obj) -> list:
    if isinstance(obj, (list, tuple)):
        return list(obj)
    if obj is sp.S.EmptySet or obj == sp.S.EmptySet:
        return []
    if isinstance(obj, (sp.FiniteSet, sp.Tuple)):
        return list(obj)
    if isinstance(obj, sp.MatrixBase):
        return list(obj)
    return [obj]


def is_unsolved(obj) -> bool:
    """The solver gave up (ConditionSet) or answered with something that is not a list of solutions."""
    return isinstance(obj, sp.Basic) and (isinstance(obj, (sp.ConditionSet, sp.ImageSet)) or obj.has(sp.ConditionSet, sp.ImageSet))


def is_set_expression(obj) -> bool:
    return isinstance(obj, (sp.Union, sp.Interval, sp.Complement, sp.Intersection)) and not isinstance(obj, sp.FiniteSet)


class Verdict:
    def __init__(self, v: str, note: str = ""):
        self.v, self.note = v, note


def combine(vs: list[Verdict]) -> Verdict:
    kinds = [v.v for v in vs]
    note = "; ".join(f"[{i}] {v.note}" for i, v in enumerate(vs) if v.note and v.v != "correct")
    if all(k == "correct" for k in kinds):
        return Verdict("correct")
    if all(k in ("correct", "unhelpful") for k in kinds):
        return Verdict("unhelpful", note)
    if all(k == "incorrect" for k in kinds):
        return Verdict("incorrect", note)
    if "error" in kinds and all(k in ("error", "correct", "unhelpful") for k in kinds):
        return Verdict("error", note)
    return Verdict("partial", note)


# ----------------------------------------------------------------------------------------------
# Grading by expected type
# ----------------------------------------------------------------------------------------------
def element_form_issue(out, exp, strict: bool) -> str:
    """Return a note when a correct element has an unusable form."""
    if has_float(out) and not has_float(exp):
        return "decimal number instead of exact value"
    o, e = ops(out), ops(exp)
    limit = (e + 2) if strict else (2 * e + 4)
    if o > limit:
        return f"unsimplified/large form ({o} operations vs {e} expected)"
    return ""


def grade_scalar(exp_text: str, out, spec: dict) -> Verdict:
    """Compare one value with an expected scalar: number, 'oo', '-oo' or 'dne'."""
    k, v = kind_val(out)
    if exp_text == "dne":
        if k == "nan" and not (isinstance(out, sp.Basic) and out.has(sp.zoo)):
            return Verdict("correct")
        if k == "accum":
            return Verdict("correct", "AccumBounds (bounded, no limit)")
        if k == "zoo":
            return Verdict("partial", "unsigned infinity (zoo/infinity) instead of 'the limit does not exist'")
        if k == "sym":
            return Verdict("partial", f"cryptic output: {out}")
        if k in ("pinf", "ninf"):
            return Verdict("incorrect", "claims an infinite limit")
        return Verdict("incorrect", "claims that the limit exists")
    if exp_text in ("oo", "-oo"):
        want = "pinf" if exp_text == "oo" else "ninf"
        if k == want:
            return Verdict("correct")
        if k == "zoo":
            return Verdict("partial", "unsigned infinity instead of signed")
        return Verdict("incorrect")
    exp = ev(exp_text)
    if exp.free_symbols:  # an expression in x (e.g. quotient of a polynomial division)
        good, bad = sample_equal(out, exp, SYMS[spec.get("var", "x")], SAMPLES)
        return Verdict("correct") if good >= 3 and not bad else Verdict("incorrect", "not equivalent to the expected expression")
    _, ev_ = kind_val(exp)
    if k != "num":
        if k in ("sym", "bool"):
            return Verdict("incorrect", f"not a number: {out}")
        return Verdict("incorrect", f"got {k}")
    tol = spec.get("numeric", 1e-9)
    if not close(v, ev_, tol):
        return Verdict("incorrect", f"got {v:.10g}, expected {ev_:.10g}")
    if spec.get("numeric"):
        return Verdict("correct")
    note = element_form_issue(out, exp, strict=bool(spec.get("simplified")))
    return Verdict("unhelpful", note) if note else Verdict("correct")


def grade_value(spec: dict, obj) -> Verdict:
    items = items_of(obj)
    if len(items) != 1:
        if isinstance(obj, sp.Basic) and is_unsolved(obj):
            return Verdict("error", f"unsolved: {obj}")
        return Verdict("incorrect", f"expected a single value, got {len(items)} items")
    return grade_scalar(spec["value"], items[0], spec)


def grade_list(spec: dict, obj) -> Verdict:
    items = items_of(obj)
    if len(items) != len(spec["values"]):
        return Verdict("incorrect", f"expected {len(spec['values'])} items, got {len(items)}")
    return combine([grade_scalar(t, o, spec) if not isinstance(o, list) else Verdict("incorrect", "nested list")
                    for t, o in zip(spec["values"], items)])


def match_sets(exp_vals: list, out_vals: list, tol: float):
    """Match expected numbers to output numbers; return (#matched, extra_real, complex_extra)."""
    unmatched = list(range(len(out_vals)))
    matched = 0
    for ev_ in exp_vals:
        for j in unmatched:
            k, v = kind_val(out_vals[j])
            if k == "num" and close(v, ev_, tol):
                unmatched.remove(j)
                matched += 1
                break
    extra_real = [out_vals[j] for j in unmatched if kind_val(out_vals[j])[0] == "num"]
    extra_cplx = [out_vals[j] for j in unmatched if kind_val(out_vals[j])[0] == "complex"]
    extra_other = [out_vals[j] for j in unmatched if kind_val(out_vals[j])[0] not in ("num", "complex")]
    return matched, extra_real, extra_cplx, extra_other


def grade_set(spec: dict, obj) -> Verdict:
    if isinstance(obj, sp.Basic) and is_unsolved(obj):
        return Verdict("error", f"unsolved: {str(obj)[:90]}")
    if is_set_expression(obj):
        return Verdict("unhelpful", f"set expression instead of a list of roots: {str(obj)[:90]}")
    out = items_of(obj)
    exps = [ev(t) for t in spec["values"]]
    tol = spec.get("numeric", 1e-9)
    exp_nums = [kind_val(e)[1] for e in exps]
    # relations, symbols or nested lists are not root lists
    if any(isinstance(o, (list, sp.logic.boolalg.Boolean)) and not isinstance(o, sp.logic.boolalg.BooleanAtom) for o in out):
        return Verdict("incorrect", f"not a list of roots: {out}")
    if any(isinstance(o, sp.Basic) and o.has(sp.CRootOf, sp.Function("rootof")) for o in out):
        return Verdict("unhelpful", "root object (rootof) instead of a usable number")
    matched, extra_real, extra_cplx, extra_other = match_sets(exp_nums, out, tol)
    if extra_other:
        return Verdict("incorrect" if matched == 0 else "partial", f"unusable items: {extra_other}")
    if not exps and not out:
        return Verdict("correct")
    if matched == len(exps) and not extra_real and not extra_cplx:
        if spec.get("numeric"):
            bulky = [o for o in out if isinstance(o, sp.Basic) and not o.is_Number and (ops(o) > 8 or o.has(sp.I))]
            if bulky:
                return Verdict("unhelpful", "exact expression with complex radicals/large form where a decimal number was needed")
            return Verdict("correct")
        notes = [n for o, e in zip(sorted(out, key=lambda o: kind_val(o)[1]), sorted(exps, key=lambda e: kind_val(e)[1]))
                 if (n := element_form_issue(o, e, False))]
        return Verdict("unhelpful", notes[0]) if notes else Verdict("correct")
    notes = []
    if matched < len(exps):
        notes.append(f"missing {len(exps) - matched} of {len(exps)} roots")
    if extra_real:
        notes.append("extra real root(s): " + ", ".join(str(sp.nsimplify(e)) if not has_float(e) else str(e) for e in extra_real))
    if extra_cplx:
        notes.append(f"{len(extra_cplx)} complex root(s) although real solutions were asked")
    if matched == 0 and exps:
        return Verdict("incorrect", "; ".join(notes))
    if not exps:
        return Verdict("incorrect" if extra_real else "partial", "; ".join(notes))
    return Verdict("partial", "; ".join(notes))


def tuple_of(item, names: list[str]):
    if isinstance(item, (dict, sp.Dict)):
        return [dict(item).get(SYMS[n], SYMS[n]) for n in names]
    return list(item) if isinstance(item, (list, tuple, sp.Tuple)) else [item]


def solutions_as_tuples(obj, names: list[str]) -> list[list]:
    if isinstance(obj, sp.Dict):
        obj = dict(obj)
    if isinstance(obj, dict):
        return [tuple_of(obj, names)]
    if isinstance(obj, list) and obj and all(isinstance(o, dict) for o in obj):
        return [tuple_of(o, names) for o in obj]
    out = []
    for it in items_of(obj):
        out.append(tuple_of(it, names))
    return out


def grade_tuples(spec: dict, obj) -> Verdict:
    names = spec["vars"]
    if isinstance(obj, sp.Basic) and is_unsolved(obj) and not isinstance(obj, sp.FiniteSet):
        return Verdict("error", f"unsolved: {str(obj)[:90]}")
    out = solutions_as_tuples(obj, names)
    exps = [[ev(c) for c in tup] for tup in spec["values"]]
    if not exps and not out:
        return Verdict("correct")
    unmatched = list(range(len(out)))
    matched = 0
    for tup in exps:
        en = [kind_val(c)[1] for c in tup]
        for j in unmatched:
            o = out[j]
            if len(o) == len(en) and all(kind_val(c)[0] == "num" and close(kind_val(c)[1], e, 1e-9) for c, e in zip(o, en)):
                unmatched.remove(j)
                matched += 1
                break
    extras = [out[j] for j in unmatched]
    if matched == len(exps) and not extras:
        bad = [n for o, e in zip(out, exps) for c, ec in zip(o, e) if (n := element_form_issue(c, ec, False))]
        return Verdict("unhelpful", bad[0]) if bad else Verdict("correct")
    notes = []
    if matched < len(exps):
        notes.append(f"missing {len(exps) - matched} of {len(exps)} solutions")
    if extras:
        notes.append(f"{len(extras)} extra/unusable solution(s): {extras}")
    return Verdict("incorrect" if matched == 0 else "partial", "; ".join(notes))


def grade_family(spec: dict, obj) -> Verdict:
    names = spec["vars"]
    sols = solutions_as_tuples(obj, names)
    if len(sols) != 1:
        return Verdict("incorrect", "expected one parametrised family")
    sol = dict(zip((SYMS[n] for n in names), sols[0]))
    free = set().union(*[sp.sympify(c).free_symbols for c in sols[0]]) if sols[0] else set()
    if not free:
        return Verdict("incorrect", "gives a single point, but there are infinitely many solutions")
    for eq in spec["eqs"]:
        if sp.simplify(ev(eq).subs(sol)) != 0:
            return Verdict("incorrect", "family does not satisfy the equations")
    return Verdict("correct")


SAMPLES = [0.37, 0.91, 1.43, 2.17, 2.9, 3.6]


def sample_equal(out, exp, var: sp.Symbol, samples: list[float]):
    good = bad = 0
    for pt in samples:
        try:
            a = complex(sp.N(out.subs(var, pt), 25))
            b = complex(sp.N(exp.subs(var, pt), 25))
        except Exception:  # noqa: BLE001
            continue
        if any(map(lambda c: c != c or abs(c) == math.inf, (a, b))) or abs(b.imag) > 1e-12 or abs(a.imag) > 1e-9 * max(1, abs(a.real)):
            continue
        if abs(a - b) <= 1e-8 * max(1.0, abs(b)):
            good += 1
        else:
            bad += 1
    return good, bad


def is_factored(e) -> bool:
    return (e.is_Mul or e.is_Pow) and sp.expand(e) != e


def grade_expr(spec: dict, obj) -> Verdict:
    items = items_of(obj)
    if len(items) != 1:
        return Verdict("incorrect", f"expected one expression, got {len(items)} items")
    out = items[0]
    if isinstance(out, list):
        return Verdict("incorrect", "nested list")
    var = SYMS[spec.get("var", "x")]
    exp = ev(spec["value"])
    samples = spec.get("samples", SAMPLES)
    if spec["type"] == "antiderivative":
        try:
            xr = sp.Symbol("xr", real=True)
            out_d = sp.diff(out.subs(var, xr), xr).subs(xr, var)
        except Exception as exc:  # noqa: BLE001
            return Verdict("incorrect", f"cannot differentiate output: {exc}")
        good, bad = sample_equal(out_d, exp, var, samples)
        form_out = out
    else:
        good, bad = sample_equal(out, exp, var, samples)
        form_out = out
    if bad or good < 3:
        return Verdict("incorrect", "not equivalent to the expected expression" if bad else "could not evaluate output")
    free = out.free_symbols - {var}
    if free:
        return Verdict("incorrect", f"unexpected symbols {free}")
    form = spec.get("form")
    note = ""
    if spec["type"] == "antiderivative":
        return Verdict("correct")
    if form == "factored" and not is_factored(sp.simplify(form_out) if False else form_out):
        note = "not in factored form"
    elif form == "expanded" and sp.expand(form_out) != form_out:
        note = "not expanded"
    elif form == "simplified" and ops(form_out) > ops(exp) + 2:
        note = f"not simplified ({ops(form_out)} operations vs {ops(exp)})"
    elif ops(form_out) > 3 * ops(exp) + 10:
        note = f"very large form ({ops(form_out)} operations vs {ops(exp)})"
    return Verdict("unhelpful", note) if note else Verdict("correct")


def eval_bool(e, val) -> bool:
    if isinstance(e, sp.logic.boolalg.BooleanAtom):
        return bool(e)
    if isinstance(e, sp.And):
        return all(eval_bool(a, val) for a in e.args)
    if isinstance(e, sp.Or):
        return any(eval_bool(a, val) for a in e.args)
    if isinstance(e, sp.Not):
        return not eval_bool(e.args[0], val)
    if isinstance(e, sp.core.relational.Relational):
        lv, rv = sp.N(e.lhs.subs(x, val), 40), sp.N(e.rhs.subs(x, val), 40)
        if lv.is_infinite or rv.is_infinite:
            return bool(e.func(lv, rv))
        d = lv - rv
        if not d.is_real:
            return False
        d = float(d)
        tol = 1e-12 * max(1.0, abs(float(sp.N(e.rhs.subs(x, val)))) if e.rhs.is_number or e.rhs.free_symbols else 1)
        return {"==": abs(d) <= tol, "!=": abs(d) > tol, "<": d < -tol, "<=": d <= tol, ">": d > tol, ">=": d >= -tol}[e.rel_op]
    return bool(e)


def predicate_of(obj):
    """Turn engine output for an inequality into a boolean SymPy expression in x."""
    if isinstance(obj, sp.Set):
        return obj.as_relational(x)
    if isinstance(obj, list):
        terms, cryptic = [], False
        for it in obj:
            if isinstance(it, sp.Symbol):
                terms.append(sp.true)
                cryptic = True
            elif isinstance(it, sp.logic.boolalg.Boolean) or isinstance(it, sp.core.relational.Relational):
                terms.append(it)
            elif isinstance(it, sp.Basic) and not it.free_symbols:
                terms.append(sp.Eq(x, it, evaluate=False))
            else:
                raise ValueError(f"unusable item {it}")
        return (sp.Or(*terms) if terms else sp.false), cryptic
    if isinstance(obj, sp.logic.boolalg.Boolean) or isinstance(obj, sp.core.relational.Relational):
        return obj
    raise ValueError("not an inequality solution")


def grade_intervals(spec: dict, obj) -> Verdict:
    if isinstance(obj, sp.ConditionSet) or (isinstance(obj, sp.Basic) and obj.has(sp.ConditionSet)):
        return Verdict("error", f"unsolved: {str(obj)[:90]}")
    try:
        pred = predicate_of(obj)
    except Exception as exc:  # noqa: BLE001
        return Verdict("incorrect", f"cannot interpret output: {exc}")
    cryptic = False
    if isinstance(pred, tuple):
        pred, cryptic = pred
    exp_set = ev(spec["set"])
    exp_pred = exp_set.as_relational(x)
    bounds = [b for b in exp_set.boundary.args if b.is_finite] if hasattr(exp_set.boundary, "args") else []
    pts = [(b, True) for b in bounds]
    nums = [float(sp.N(b)) for b in bounds]
    lo, hi = (min(nums) - 5, max(nums) + 5) if nums else (-12, 12)
    k = math.floor(lo * 4)
    while k / 4 <= hi:
        pts.append((sp.Rational(k, 4), False))
        k += 1
    pts = [(p_, is_b) for p_, is_b in pts if is_b or not any(sp.N(p_ - b) == 0 for b in bounds)]  # grid points on a boundary
    for b in bounds:
        pts += [(b + sp.Rational(1, 10**5), False), (b - sp.Rational(1, 10**5), False)]
    pts += [(sp.Integer(-1000), False), (sp.Integer(1000), False)]
    bad_interior = bad_boundary = 0
    for pt, is_b in pts:
        try:
            want = eval_bool(exp_pred, pt)
            got = eval_bool(pred, pt)
        except Exception:  # noqa: BLE001
            got, want = None, None
        if got is None:
            continue
        if want != got:
            if is_b:
                bad_boundary += 1
            else:
                bad_interior += 1
    if bad_interior:
        return Verdict("incorrect", f"wrong at {bad_interior} sample points")
    if bad_boundary:
        return Verdict("partial", "endpoint included/excluded wrongly or isolated point missing")
    notes = []
    if cryptic:
        notes.append("cryptic output: '[x]' means all real numbers")
    for r in pred.atoms(sp.core.relational.Relational):
        side = r.rhs if r.lhs == x else r.lhs
        if side.has(x):
            continue
        try:
            if ops(side) > ops(sp.simplify(side)) + 1:
                notes.append(f"unsimplified bound {side}")
                break
        except Exception:  # noqa: BLE001
            pass
    return Verdict("unhelpful", "; ".join(notes)) if notes else Verdict("correct")


def periodic_values(obj, period: float, window: float) -> list[float] | None:
    """Numbers described by an engine answer inside [-window, window]; None when it cannot be expanded."""
    vals: list[float] = []

    def add_expr(expr, n_sym):
        for k in range(-12, 13):
            v = kind_val(expr.subs(n_sym, k))
            if v[0] == "num" and abs(v[1]) <= window:
                vals.append(v[1])

    def walk(o) -> bool:
        if isinstance(o, sp.Union):
            return all(walk(a) for a in o.args)
        if isinstance(o, sp.ImageSet):
            lam = o.lamda
            add_expr(lam.expr, lam.variables[0])
            return True
        if isinstance(o, sp.FiniteSet):
            for a in o:
                v = kind_val(a)
                if v[0] != "num":
                    return False
                vals.append(v[1])
            return True
        return False

    return vals if walk(obj) else None


def grade_periodic(spec: dict, obj) -> Verdict:
    if isinstance(obj, sp.ConditionSet):
        return Verdict("error", f"unsolved: {str(obj)[:90]}")
    period = float(sp.N(ev(spec["period"])))
    window = 2 * period
    base = [float(sp.N(ev(b))) for b in spec["base"]]
    want = sorted({round(b + k * period, 9) for b in base for k in range(-6, 7) if abs(b + k * period) <= window})
    if isinstance(obj, sp.Basic):
        got_raw = periodic_values(obj, period, window)
    else:
        got_raw = [kind_val(o)[1] for o in items_of(obj) if kind_val(o)[0] == "num"]
    if got_raw is None:
        return Verdict("incorrect", f"cannot interpret: {str(obj)[:80]}")
    got = sorted({round(v, 9) for v in got_raw})
    if len(got) == len(want) and all(abs(a - b) < 1e-6 for a, b in zip(got, want)):
        return Verdict("correct")
    # a finite list that holds only the solutions within one period: principal values
    base_mod = sorted({round(b % period, 6) for b in base})
    got_mod = sorted({round(v % period, 6) for v in got})
    if got and all(g in base_mod for g in got_mod):
        return Verdict("partial", "principal values only, no general solution (+ k*period)")
    return Verdict("incorrect", f"got {got[:6]}")


GRADERS = {
    "periodic": grade_periodic,
    "set": grade_set,
    "value": grade_value,
    "list": grade_list,
    "tuples": grade_tuples,
    "family": grade_family,
    "expr": grade_expr,
    "antiderivative": grade_expr,
    "intervals": grade_intervals,
}


def grade_one(engine: str, problem: dict, rec: dict) -> dict:
    spec = problem["expected"]
    status = rec["status"]
    base = {"id": problem["id"], "engine": engine, "status": status, "ms": rec.get("ms"),
            "output": rec.get("output") if status == "ok" else None, "message": rec.get("message")}
    if status == "timeout":
        return {**base, "verdict": "timeout", "note": rec.get("message", "")}
    if status == "error":
        msg = rec.get("message", "")
        if spec["type"] == "value" and spec["value"] == "dne" and re.search(r"does not exist|distinct", msg, re.I):
            return {**base, "verdict": "correct", "note": "reports non-existence as an error message"}
        return {**base, "verdict": "error", "note": msg[:200]}
    if "rootof" in (rec.get("output") or ""):
        return {**base, "verdict": "unhelpful", "note": "Giac rootof(...) object instead of a usable number"}
    try:
        obj = parse_output(engine, rec)
    except Exception as exc:  # noqa: BLE001
        return {**base, "verdict": "incorrect", "note": f"unparseable output ({type(exc).__name__}): {rec.get('output', '')[:80]}"}
    try:
        verdict = GRADERS[spec["type"]](spec, obj)
    except Exception as exc:  # noqa: BLE001
        return {**base, "verdict": "incorrect", "note": f"grader failure ({type(exc).__name__}: {exc}); needs hand review"}
    return {**base, "verdict": verdict.v, "note": verdict.note}


SELFTESTS = [
    # (problem id, engine, output text or srepr, expected verdict)
    ("eq-quad-1", "giac", "[2,3]", "correct"),
    ("eq-quad-1", "giac", "[3,2]", "correct"),
    ("eq-quad-1", "giac", "[2]", "partial"),
    ("eq-quad-1", "giac", "[2,3,4]", "partial"),
    ("eq-quad-1", "giac", "[1,4]", "incorrect"),
    ("eq-quad-1", "giac", "[]", "incorrect"),
    ("eq-quad-1", "giac", "[2.0,3.0]", "unhelpful"),
    ("eq-quad-1", "giac", "[2,3,i,-i]", "partial"),
    ("eq-quad-noreal", "giac", "[]", "correct"),
    ("eq-quad-noreal", "giac", "[i,-i]", "partial"),
    ("eq-quad-noreal", "giac", "[1]", "incorrect"),
    ("eq-quad-irrational", "giac", "[-sqrt(2)+1,sqrt(2)+1]", "correct"),
    ("eq-quad-irrational", "giac", "[-sqrt(2)-1,sqrt(2)+1]", "partial"),
    ("in-quad-gt", "giac", "[x<2,x>3]", "correct"),
    ("in-quad-gt", "giac", "[x<=2,x>3]", "partial"),
    ("in-quad-gt", "giac", "[x>2,x<3]", "incorrect"),
    ("in-quad-gt", "giac", "[]", "incorrect"),
    ("in-quad-le", "giac", "[((x>=-2) and (x<=2))]", "correct"),
    ("in-quad-le", "giac", "[((x>-2) and (x<2))]", "partial"),
    ("in-isolated-point", "giac", "[1,x<=-2]", "correct"),
    ("in-isolated-point", "giac", "[x<=-2]", "partial"),
    ("in-all-reals", "giac", "[x]", "unhelpful"),
    ("in-no-solution", "giac", "[]", "correct"),
    ("li-exam-v25a-dne", "giac", "undef", "correct"),
    ("li-exam-v25a-dne", "giac", "infinity", "partial"),
    ("li-exam-v25a-dne", "giac", "+infinity", "incorrect"),
    ("li-exam-v25a-dne", "giac", "3", "incorrect"),
    ("li-removable", "giac", "4", "correct"),
    ("li-removable", "giac", "5", "incorrect"),
    ("li-removable", "giac", "4.0", "unhelpful"),
    ("li-higher-degree", "giac", "+infinity", "correct"),
    ("li-higher-degree", "giac", "infinity", "partial"),
    ("li-higher-degree", "giac", "-infinity", "incorrect"),
    ("d-poly", "giac", "3*x^2-8*x+2", "correct"),
    ("d-poly", "giac", "3*x^2-8*x+3", "incorrect"),
    ("d-poly", "giac", "3*x^2-4*2*x+2", "correct"),
    ("si-factor-cubic", "giac", "(x-2)*(x-1)*(x+2)", "correct"),
    ("si-factor-cubic", "giac", "x^3-x^2-4*x+4", "unhelpful"),
    ("si-expand", "giac", "(x+2)^3", "unhelpful"),
    ("si-log-combine", "giac", "2*ln(3)+ln(4)-ln(6)", "unhelpful"),
    ("si-log-combine", "giac", "ln(6)", "correct"),
    ("r2-int-xexp", "giac", "x*exp(x)-exp(x)", "correct"),
    ("r2-int-xexp", "giac", "x*exp(x)", "incorrect"),
    ("sy-nonlinear-circle-line", "giac", "[[3,4],[4,3]]", "correct"),
    ("sy-nonlinear-circle-line", "giac", "[[3,4]]", "partial"),
    ("sy-inconsistent", "giac", "[]", "correct"),
    ("sy-dependent", "giac", "[[-y+1,y]]", "correct"),
    ("sy-dependent", "giac", "[[1,0]]", "incorrect"),
    ("ve-projection", "giac", "[8/5,16/5]", "correct"),
    ("ve-projection", "giac", "[8/5,3]", "partial"),
    ("sy-linear-2", "sympy", "Dict({Symbol('x'): Integer(2), Symbol('y'): Integer(3)})", "correct"),
    ("sy-linear-2", "sympy", "Dict({Symbol('x'): Integer(2), Symbol('y'): Integer(4)})", "incorrect"),
    ("eq-quad-1", "sympy", "FiniteSet(Integer(2), Integer(3))", "correct"),
    ("eq-quad-1", "sympy", "ConditionSet(Symbol('x'), Eq(Symbol('x'), Integer(1)), Reals)", "error"),
    ("in-quad-gt", "sympy", "Union(Interval(-oo, Integer(2), true, true), Interval(Integer(3), oo, true, true))", "correct"),
    ("in-quad-gt", "sympy", "Interval.open(Integer(2), Integer(3))", "incorrect"),
]


def selftest(corpus: list[dict]) -> int:
    pmap = {p["id"]: p for p in corpus}
    fails = 0
    for pid, engine, out, want in SELFTESTS:
        rec = {"status": "ok", "output": out, "repr": out}
        got = grade_one(engine, pmap[pid], rec)["verdict"]
        if got != want:
            fails += 1
            print(f"SELFTEST FAIL {pid} [{engine}] {out!r}: got {got}, want {want}", file=sys.stderr)
    print(f"selftest: {len(SELFTESTS) - fails}/{len(SELFTESTS)} passed", file=sys.stderr)
    return fails


# ----------------------------------------------------------------------------------------------
# Corpus verification (independent numeric checks of the expected answers)
# ----------------------------------------------------------------------------------------------
def verify_corpus(corpus: list[dict]) -> list[dict]:
    import mpmath as mp
    import numpy as np

    mp.mp.dps = 40
    npns = {n: getattr(np, n) for n in ("exp", "log", "sqrt", "sin", "cos", "tan", "log10", "log2", "pi", "e", "abs")}
    npns.update(np=np, atan=np.arctan, acos=np.arccos)
    mpns = {n: getattr(mp, n) for n in ("exp", "log", "sqrt", "sin", "cos", "tan", "log10", "pi", "e")}
    mpns.update(atan=mp.atan, acos=mp.acos, abs=abs)
    report = []

    def expected_numbers(spec: dict) -> list[float]:
        if spec["type"] in ("set", "list"):
            return [float(sp.N(ev(v), 30)) for v in spec["values"]]
        if spec["type"] == "value":
            return [float(sp.N(ev(spec["value"]), 30))]
        return []

    for p in corpus:
        ver = p.get("verify")
        if not ver:
            continue
        spec, kind, ok, note = p["expected"], ver["kind"], True, ""
        try:
            if kind == "roots":
                lo, hi = ver["dom"]
                xs = np.linspace(lo, hi, 400001)
                with np.errstate(all="ignore"):
                    ys = eval(ver["f"], {"__builtins__": {}}, {**npns, "x": xs})  # noqa: S307
                    fn = lambda v: eval(ver["f"], {"__builtins__": {}}, {**npns, "x": v})  # noqa: E731,S307
                    fin = np.isfinite(ys)
                    idx = np.where(fin[:-1] & fin[1:] & (np.sign(ys[:-1]) * np.sign(ys[1:]) < 0))[0]
                    found = []
                    for i in idx:
                        a, b = xs[i], xs[i + 1]
                        for _ in range(80):
                            m = (a + b) / 2
                            if np.sign(fn(a)) * np.sign(fn(m)) <= 0:
                                b = m
                            else:
                                a = m
                        r = (a + b) / 2
                        if abs(float(fn(r))) < 1e-6:
                            found.append(float(r))
                    exp = expected_numbers(spec)
                    tol = 1e-5 if spec.get("numeric") else 1e-6
                    for e_ in exp:
                        if abs(float(fn(e_))) > 1e-6 * max(1.0, abs(float(fn(e_ + 1e-3)))):
                            ok, note = False, f"residual at expected root {e_}: {float(fn(e_))}"
                    if len(found) != len(exp) or not all(any(abs(f_ - e_) <= tol * max(1, abs(e_)) for f_ in found) for e_ in exp):
                        # double roots do not change sign: accept when every expected root is a zero and none is missed by sign change
                        if not all(any(abs(f_ - e_) <= tol * max(1, abs(e_)) for e_ in exp) for f_ in found):
                            ok, note = False, f"scan found roots {found}, expected {exp}"
            elif kind == "holds":
                lo, hi = ver["dom"]
                xs = np.concatenate([np.linspace(lo, hi, 20001), np.random.default_rng(1).uniform(lo, hi, 4000)])
                with np.errstate(all="ignore"):
                    got = eval(ver["cond"], {"__builtins__": {}}, {**npns, "x": xs})  # noqa: S307
                exp_pred = ev(spec["set"]).as_relational(x)
                bounds = [float(sp.N(b)) for b in ev(spec["set"]).boundary.args if b.is_finite]
                bad = 0
                for v, g in zip(xs, got):
                    if any(abs(v - b) < 1e-6 for b in bounds):
                        continue
                    if eval_bool(exp_pred, sp.Float(v, 30)) != bool(g):
                        bad += 1
                if bad:
                    ok, note = False, f"{bad} sample points disagree"
            elif kind == "deriv":
                order = ver.get("order", 1)
                exp = ev(spec["value"])
                for pt in spec.get("samples", SAMPLES):
                    f = lambda t: eval(ver["f"], {"__builtins__": {}}, {**mpns, "x": t})  # noqa: E731,S307
                    num = mp.diff(f, mp.mpf(pt), n=order)
                    sym = sp.N(exp.subs(x, pt), 25)
                    if abs(complex(num) - complex(sym)) > 1e-8 * max(1, abs(complex(sym))):
                        ok, note = False, f"at {pt}: numeric {num} vs expected {sym}"
                        break
            elif kind == "limit":
                f = lambda t: eval(ver["f"], {"__builtins__": {}}, {**mpns, "x": t})  # noqa: E731,S307
                at = ver["at"]
                if at in ("inf", "-inf"):
                    sgn = 1 if at == "inf" else -1
                    seq = [(sgn * mp.mpf(10) ** k_, None) for k_ in (6, 9, 12)]
                    sides = {"away": [f(v) for v, _ in seq]}
                else:
                    sides = {"right": [f(mp.mpf(at) + mp.mpf(10) ** -k_) for k_ in (4, 8, 12)],
                             "left": [f(mp.mpf(at) - mp.mpf(10) ** -k_) for k_ in (4, 8, 12)]}
                want = spec["value"]
                if want == "dne":
                    lv, rv = sides["left"][-1], sides["right"][-1]
                    if not (abs(lv - rv) > 1e-3 or any(abs(abs(v) - 1e8) > 0 and abs(v) > 1e6 for v in (lv, rv)) and (lv * rv < 0 or abs(lv - rv) > 1e-3)):
                        ok, note = False, f"sides do not differ: {lv}, {rv}"
                elif want in ("oo", "-oo"):
                    sgn = 1 if want == "oo" else -1
                    if not all(sgn * v[-1] > 1e5 for v in sides.values()):
                        ok, note = False, f"not diverging to {want}: {sides}"
                else:
                    L = sp.N(ev(want), 25)
                    for name, vals in sides.items():
                        if abs(complex(vals[-1]) - complex(L)) > 1e-3:
                            ok, note = False, f"{name}: {vals[-1]} vs {L}"
            elif kind == "integral":
                f = lambda t: eval(ver["f"], {"__builtins__": {}}, {**mpns, "x": t})  # noqa: E731,S307
                val = mp.quad(f, ver.get("pts") or [ver["a"], ver["b"]])
                if abs(complex(val) - complex(sp.N(ev(spec["value"]), 25))) > 1e-8:
                    ok, note = False, f"quad {val}"
            elif kind == "valexpr":
                exp = expected_numbers(spec)
                got = [float(eval(e_, {"__builtins__": {}}, {**npns})) for e_ in ver["exprs"]]  # noqa: S307
                tol = spec.get("numeric", 1e-9)
                if len(got) != len(exp) or any(abs(g - e_) > tol * max(1, abs(e_)) for g, e_ in zip(got, exp)):
                    ok, note = False, f"numeric {got} vs expected {exp}"
            elif kind == "tuples":
                for sol in ver["sols"]:
                    env = dict(zip(ver["vars"], sol))
                    for eq in ver["eqs"]:
                        if abs(float(eval(eq, {"__builtins__": {}}, {**npns, **env}))) > 1e-9:  # noqa: S307
                            ok, note = False, f"{sol} violates {eq}"
        except Exception as exc:  # noqa: BLE001
            ok, note = False, f"verifier failed: {type(exc).__name__}: {exc}"
        report.append({"id": p["id"], "kind": kind, "ok": ok, "note": note})
    return report


# ----------------------------------------------------------------------------------------------
# Statistics and report
# ----------------------------------------------------------------------------------------------
def pct(values: list[float], q: float) -> float:
    if not values:
        return float("nan")
    s = sorted(values)
    k = (len(s) - 1) * q
    f, c = math.floor(k), math.ceil(k)
    return s[f] + (s[c] - s[f]) * (k - f)


def speed_stats(rows: list[dict]) -> dict:
    ms = [r["ms"] for r in rows if r.get("ms") is not None]
    return {"n": len(ms), "median": statistics.median(ms) if ms else None, "p90": pct(ms, 0.9),
            "max": max(ms) if ms else None, "mean": statistics.mean(ms) if ms else None}


def fmt_ms(v) -> str:
    if v is None or v != v:
        return "–"
    return f"{v:.1f}" if v < 10 else f"{v:.0f}"


def md_escape(s) -> str:
    return str(s).replace("|", "\\|").replace("\n", " ")


def build_report(doc: dict, corpus: list[dict], notes: str) -> str:
    engines = doc["engines"]
    cats = list(dict.fromkeys(p["category"] for p in corpus))
    pmap = {p["id"]: p for p in corpus}
    main = [e for e in engines if e != "sympy_naive"]
    L: list[str] = []
    L.append("# CAS-benchmark: Giac vs SymPy for mattelæreren\n")
    L.append(f"Generert av `scripts/bench/cas/grade.py`. Korpus: **{len(corpus)} oppgaver** i {len(cats)} kategorier "
             f"(`scripts/bench/cas/corpus.json`), {sum(1 for p in corpus if p.get('source'))} av dem hentet fra eksamener "
             f"(`source`). Motorer: {', '.join(f'{e} ({doc['versions'][e]})' for e in engines)}. "
             f"Timeout per kall: 10 s.\n")
    L.append("Karakterer: **correct** riktig og brukbart · **partial** delvis riktig (ekstra/manglende røtter, komplekse røtter "
             "når reelle ble bedt om, feil endepunkt, uten fortegn på ∞ …) · **incorrect** feil · **unhelpful** riktig men "
             "ubrukelig form (desimaltall der eksakt ventes, enorme/uforenklede uttrykk, kryptisk utskrift) · **error** "
             "feilmelding eller uløst (`ConditionSet`) · **timeout**.\n")

    L.append("## Sammendrag: karakterer per motor\n")
    L.append("| Motor | correct | partial | incorrect | unhelpful | error | timeout | n |")
    L.append("|---|---|---|---|---|---|---|---|")
    for e in engines:
        c = doc["summary"][e]["total"]
        L.append(f"| {e} | " + " | ".join(str(c.get(v, 0)) for v in VERDICTS) + f" | {sum(c.values())} |")
    L.append("")
    L.append("**Motorene.** `giac`: `solve`, `limit`, `int` … i Giac (WASM). `sympy`: idiomatisk SymPy med variabler deklarert reelle og "
             "`solveset(…, S.Reals)` for likninger/ulikheter. `sympy_solve`: samme kode, men `solve()` der `sympy` bruker "
             "`solveset(…, S.Reals)`. `sympy_naive`: vanlig `Symbol('x')` uten antakelser og den «naive» måten å kalle SymPy på "
             "(`solve()` uten reelt domene, `limit()` uten `dir`) – der korpuset har en egen `sympy_naive`-kode; ellers samme kode som `sympy`.\n")

    L.append("## Per kategori (correct / partial / incorrect / unhelpful / error / timeout)\n")
    L.append("| Kategori | n | " + " | ".join(main) + " |")
    L.append("|---|---|" + "---|" * len(main))
    for cat in cats:
        n = sum(1 for p in corpus if p["category"] == cat)
        cells = []
        for e in main:
            c = doc["summary"][e]["by_category"].get(cat, {})
            cells.append(" / ".join(str(c.get(v, 0)) for v in VERDICTS))
        L.append(f"| {cat} | {n} | " + " | ".join(cells) + " |")
    L.append("")

    ex = [p["id"] for p in corpus if p.get("source")]
    if ex:
        L.append("### Eksamensoppgaver (kun de med `source`)\n")
        L.append("| Motor | correct | partial | incorrect | unhelpful | error | timeout | n |")
        L.append("|---|---|---|---|---|---|---|---|")
        for e in main:
            c = Counter(r["verdict"] for r in doc["graded"][e] if r["id"] in ex)
            L.append(f"| {e} | " + " | ".join(str(c.get(v, 0)) for v in VERDICTS) + f" | {sum(c.values())} |")
        L.append("")

    L.append("## Hastighet (varm, ms per kall)\n")
    L.append("Giac: tid målt i prosessen (`ms` fra `casEval`, WASM i en worker-tråd, varm instans, tilstand nullstilt per uttrykk). "
             "SymPy: tid for `exec` + `str(resultat)` i en varm worker-prosess med tømt cache per oppgave (uten IPC). "
             f"Hver oppgave er kjørt {doc['repeat']} ganger; tallene er medianen per oppgave, og tabellene er fordelingen over oppgaver.\n")
    L.append("| Kategori | " + " | ".join(f"{e} median / p90 / maks" for e in main) + " |")
    L.append("|---|" + "---|" * len(main))
    for cat in cats + ["ALLE"]:
        cells = []
        for e in main:
            st = doc["speed"][e]["by_category"].get(cat) if cat != "ALLE" else doc["speed"][e]["total"]
            cells.append(f"{fmt_ms(st['median'])} / {fmt_ms(st['p90'])} / {fmt_ms(st['max'])}" if st else "–")
        L.append(f"| {cat} | " + " | ".join(cells) + " |")
    L.append("")
    slow = doc["speed"]["slowest"]
    L.append("Tregeste oppgaver (median ms): " + "; ".join(f"{e}: " + ", ".join(f"`{i}` {fmt_ms(m)}" for i, m in slow[e]) for e in main) + "\n")
    fp = doc["speed"]
    L.append("Første kjøring av oppgavene (pass 1, inkluderer første bruk av hver funksjon i en ellers varm prosess): " + "; ".join(
        f"{e} median {fmt_ms(fp[e]['first_pass']['median'])} / p90 {fmt_ms(fp[e]['first_pass']['p90'])} / maks {fmt_ms(fp[e]['first_pass']['max'])} ms" for e in main) + ".\n")
    L.append("### Kald start\n")
    L.append("| Motor | metode | median (ms) | alle målinger (ms) |")
    L.append("|---|---|---|---|")
    for e in [m for m in main if m in doc["cold_labels"]]:
        for label, key in doc["cold_labels"][e]:
            vals = doc["cold"][e].get(key, [])
            if vals:
                L.append(f"| {e} | {label} | {fmt_ms(statistics.median(vals))} | {', '.join(fmt_ms(v) for v in vals)} |")
    L.append("")

    L.append("## Oppgaver der motorene er uenige eller begge har feil\n")
    L.append("Utgangspunktet er svaret vi har utledet matematisk (kolonnen *forventet*); begge motorers svar er sjekket mot det "
             "numerisk. `—` betyr at motoren ikke ble kjørt på oppgaven.\n")
    diffs = doc["differences"]
    if not diffs:
        L.append("(ingen)\n")
    for d in diffs:
        p = pmap[d["id"]]
        L.append(f"### `{d['id']}` ({p['category']}): {p['description']}\n")
        exp = p["expected"]
        exp_txt = next((exp[k] for k in ("value", "values", "set", "eqs", "base") if k in exp), "")
        if exp.get("type") in ("set", "tuples") and not exp_txt:
            exp_txt = "∅ (no real solutions)"
        L.append(f"- **Forventet:** `{md_escape(exp_txt)}`" + (f" ({p['source']})" if p.get("source") else ""))
        L.append(f"- Giac-input: `{md_escape(p['giac'])}`")
        L.append(f"- SymPy-kode: `{md_escape(p['sympy'].replace(chr(10), '; '))}`")
        for e in engines:
            r = d["results"].get(e)
            if not r:
                continue
            out = r["output"] if r["output"] is not None else r["message"]
            L.append(f"- **{e}** → `{md_escape(out)[:230]}` — **{r['verdict']}**" + (f" ({md_escape(r['note'])[:200]})" if r["note"] else ""))
        L.append("")

    if doc.get("corpus_verification"):
        v = doc["corpus_verification"]
        bad = [r for r in v if not r["ok"]]
        L.append("## Kontroll av fasit\n")
        L.append(f"Fasiten er utledet for hånd og kryss-sjekket mot begge motorene. I tillegg er {len(v)} av {len(corpus)} fasitsvar "
                 f"kontrollert uavhengig av alle CAS med numeriske metoder (rotskanning, differenskvotienter, kvadratur, "
                 f"grenseverdi-følger): {len(v) - len(bad)} bestått, {len(bad)} avvik.\n")
        for r in bad:
            L.append(f"- avvik `{r['id']}`: {r['note']}")
        L.append("")

    L.append("## Slik kjører du målingen på nytt\n")
    L.append("```sh\n"
             "scripts/bench/cas/run_giac.sh                          # data/bench/cas/giac.json (krever npm run cas:fetch)\n"
             "cd figurmotor\n"
             "uv run python ../scripts/bench/cas/run_sympy.py          # sympy.json (solveset, reelle variabler)\n"
             "uv run python ../scripts/bench/cas/run_sympy.py --solve --cold 0   # sympy_solve.json\n"
             "uv run python ../scripts/bench/cas/run_sympy.py --naive --cold 0   # sympy_naive.json\n"
             "uv run python ../scripts/bench/cas/grade.py --selftest   # tester selve vurderingen\n"
             "uv run python ../scripts/bench/cas/grade.py --verify-corpus   # vurder + kontroller fasiten numerisk, skriv results.json og REPORT.md\n"
             "```\n"
             "Ikke-vurderte timeout-/hengeprøver: `scripts/bench/cas/stress.json` kan kjøres med `--corpus` på begge løperne.\n")
    if notes:
        L.append(notes.strip() + "\n")
    return "\n".join(L)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=str(ROOT / "data/bench/cas"))
    ap.add_argument("--corpus", default=str(ROOT / "scripts/bench/cas/corpus.json"))
    ap.add_argument("--verify-corpus", action="store_true")
    ap.add_argument("--selftest", action="store_true", help="check the grader itself on synthetic outputs and exit")
    args = ap.parse_args()
    d = Path(args.dir)
    corpus = json.loads(Path(args.corpus).read_text())
    if args.selftest:
        sys.exit(1 if selftest(corpus) else 0)
    pmap = {p["id"]: p for p in corpus}

    engines, graded, versions, cold, speed = [], {}, {}, {}, {}
    raw = {}
    for name in ("giac", "sympy", "sympy_solve", "sympy_naive"):
        f = d / f"{name}.json"
        if not f.exists():
            continue
        data = json.loads(f.read_text())
        raw[name] = data
        engines.append(name)
        versions[name] = data.get("version", "")
        graded[name] = [grade_one(name, pmap[r["id"]], r) for r in data["results"] if r["id"] in pmap]
        print(f"graded {name}: {Counter(g['verdict'] for g in graded[name])}", file=sys.stderr)

    summary = {}
    for e in engines:
        by_cat = defaultdict(Counter)
        for g in graded[e]:
            by_cat[pmap[g["id"]]["category"]][g["verdict"]] += 1
        summary[e] = {"total": dict(Counter(g["verdict"] for g in graded[e])), "by_category": {k: dict(v) for k, v in by_cat.items()}}

    for e in engines:
        rows_by_cat = defaultdict(list)
        for g in graded[e]:
            rows_by_cat[pmap[g["id"]]["category"]].append(g)
        first = [r["ms_all"][0] for r in raw[e]["results"] if r.get("ms_all")]
        speed[e] = {"total": speed_stats(graded[e]), "by_category": {c: speed_stats(v) for c, v in rows_by_cat.items()},
                    "first_pass": {"median": statistics.median(first), "p90": pct(first, 0.9), "max": max(first)}}
    slowest = {e: [(g["id"], g["ms"]) for g in sorted(graded[e], key=lambda g: -(g["ms"] or 0))[:5]] for e in engines}
    speed["slowest"] = slowest

    for e in ("giac", "sympy"):
        if e not in raw:
            continue
        cs = raw[e].get("cold_start", [])
        cold[e] = {k: [c[k] for c in cs if k in c] for k in ("wall_ms", "first_call_ms", "wall_ms_five_features")}
    cold_labels = {
        "giac": [("`npm run cas` start → første resultat (npm + tsx + Giac-WASM)", "wall_ms"), ("Giac-lasting + første kall i prosessen", "first_call_ms")],
        "sympy": [("Python-prosess start → første resultat (`import sympy` + `solveset`)", "wall_ms"),
                  ("samme prosess, men også `diff`, `limit`, `integrate`, ulikhet og `simplify` én gang hver", "wall_ms_five_features")],
    }

    # Differences: any problem where the main engines' verdicts differ, or where both are not "correct".
    diffs = []
    by_id = {e: {g["id"]: g for g in graded[e]} for e in engines}
    for p in corpus:
        res = {e: by_id[e].get(p["id"]) for e in engines}
        vs = [res[e]["verdict"] for e in engines if res.get(e) and e != "sympy_naive"]
        sn = res.get("sympy_naive")
        if len(set(vs)) > 1 or vs[0] != "correct" or (sn and sn["verdict"] != "correct"):
            diffs.append({"id": p["id"], "results": {e: r for e, r in res.items() if r}})

    doc = {"engines": engines, "versions": versions, "repeat": raw["giac"]["repeat"] if "giac" in raw else None,
           "summary": summary, "speed": speed, "cold": cold, "cold_labels": cold_labels,
           "graded": graded, "differences": diffs}
    if args.verify_corpus:
        doc["corpus_verification"] = verify_corpus(corpus)
        bad = [r for r in doc["corpus_verification"] if not r["ok"]]
        print(f"corpus verification: {len(doc['corpus_verification'])} checked, {len(bad)} failed", file=sys.stderr)
        for r in bad:
            print("  FAIL", r["id"], r["note"], file=sys.stderr)
    (d / "results.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False, default=str))
    notes_file = d / "NOTES.md"
    notes = notes_file.read_text() if notes_file.exists() else ""
    (d / "REPORT.md").write_text(build_report(doc, corpus, notes))
    print(f"wrote {d / 'results.json'} and {d / 'REPORT.md'}", file=sys.stderr)


if __name__ == "__main__":
    main()
