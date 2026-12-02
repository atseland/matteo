#!/usr/bin/env bash
# Run the CAS benchmark corpus through Giac, via `npm run cas -- --json` (src/lib/cas/giac.ts).
#
#   scripts/bench/cas/run_giac.sh [--repeat N] [--cold N] [--timeout MS] [--only ID,ID] [--out PATH]
#
# Each pass starts one `npm run cas` process (one warm Giac instance, a fresh state per expression),
# preceded by a throw-away warm-up expression. The latency of a problem is the median over passes of the
# per-call `ms` reported by the JSON output. Cold start = wall time of a complete
# `npm run cas -- --json "<expr>"` (npm + tsx + Giac WASM load + first call), measured --cold times.
# Output: data/bench/cas/giac.json (same layout as run_sympy.py).
# Requires: Giac installed (npm run cas:fetch), python3 (JSON handling only).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CORPUS="$ROOT/scripts/bench/cas/corpus.json"
OUT="$ROOT/data/bench/cas/giac.json"
REPEAT=3
COLD=5
TIMEOUT=10000
ONLY=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repeat) REPEAT="$2"; shift 2 ;;
    --cold) COLD="$2"; shift 2 ;;
    --timeout) TIMEOUT="$2"; shift 2 ;;
    --only) ONLY="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --corpus) CORPUS="$2"; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$(dirname "$OUT")"
cd "$ROOT"

# One Giac expression per line; the first line is the warm-up.
CORPUS="$CORPUS" ONLY="$ONLY" WORK="$WORK" python3 -I - <<'PY'
import json, os
only = set(filter(None, os.environ["ONLY"].split(",")))
probs = [p for p in json.load(open(os.environ["CORPUS"])) if p.get("giac") and (not only or p["id"] in only)]
with open(os.path.join(os.environ["WORK"], "inputs.txt"), "w") as f:
    f.write("1+1\n")
    for p in probs:
        assert "\n" not in p["giac"], p["id"]
        f.write(p["giac"] + "\n")
json.dump([p["id"] for p in probs], open(os.path.join(os.environ["WORK"], "ids.json"), "w"))
PY

for ((i = 1; i <= REPEAT; i++)); do
  npm run --silent cas -- --json --timeout "$TIMEOUT" < "$WORK/inputs.txt" > "$WORK/pass$i.json" || true
  echo "pass $i/$REPEAT done" >&2
done

# Cold start: process start to first result.
: > "$WORK/cold.txt"
for ((i = 1; i <= COLD; i++)); do
  start=$(python3 -I -c 'import time; print(time.time())')
  npm run --silent cas -- --json "solve(x^2-5x+6=0,x)" > "$WORK/cold_out.json" || true
  end=$(python3 -I -c 'import time; print(time.time())')
  python3 -I -c "
import json, sys
r = json.load(open('$WORK/cold_out.json'))[0]
print(json.dumps({'wall_ms': ($end - $start) * 1000, 'first_call_ms': r['ms']}))" >> "$WORK/cold.txt"
done

WORK="$WORK" OUT="$OUT" REPEAT="$REPEAT" TIMEOUT="$TIMEOUT" python3 -I - <<'PY'
import json, os, statistics
work = os.environ["WORK"]
ids = json.load(open(f"{work}/ids.json"))
results = {}
for i in range(1, int(os.environ["REPEAT"]) + 1):
    rows = json.load(open(f"{work}/pass{i}.json"))[1:]  # drop the warm-up
    assert len(rows) == len(ids), (len(rows), len(ids))
    for pid, row in zip(ids, rows):
        if row["ok"]:
            rec = {"status": "ok", "output": row["output"]}
        elif row["error"] == "timeout":
            rec = {"status": "timeout", "message": row["message"]}
        else:
            rec = {"status": "error", "message": f'{row["error"]}: {row["message"]}'}
        r = results.setdefault(pid, {"id": pid, "engine": "giac", **rec, "ms_all": []})
        r["ms_all"].append(row["ms"])
for r in results.values():
    r["ms"] = statistics.median(r["ms_all"])
cold = [json.loads(l) for l in open(f"{work}/cold.txt") if l.strip()]
doc = {
    "engine": "giac",
    "version": "giac (WASM) via src/lib/cas/giac.ts",
    "timeout_s": int(os.environ["TIMEOUT"]) / 1000,
    "repeat": int(os.environ["REPEAT"]),
    "cold_start": cold,
    "results": list(results.values()),
}
json.dump(doc, open(os.environ["OUT"], "w"), indent=1, ensure_ascii=False)
bad = [r for r in results.values() if r["status"] != "ok"]
print(f"{len(results)} problems, {sum(r['status']=='error' for r in bad)} errors, "
      f"{sum(r['status']=='timeout' for r in bad)} timeouts -> {os.environ['OUT']}")
PY
