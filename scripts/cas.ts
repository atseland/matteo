/**
 * Giac CAS from the command line, for agents and developers checking mathematics.
 *
 *   npm run cas -- "solve(x^2-5x+6=0,x)" "diff(ln(x)^2,x)"
 *   printf 'factor(x^3-x)\nlimit(sin(x)/x,x,0)\n' | npm run cas
 *   npm run cas -- --json "int(x*e^x,x)"
 *   npm run cas -- --timeout 30000 "..."
 *
 * Each expression is evaluated independently (fresh state). Output: one line per expression,
 * `input  =>  result`, or `input  =>  ERROR (kind): message`. Exit code 1 if any failed.
 * Giac must be installed first: scripts/fetch-giac.sh.
 *
 * Server mode, for other programs (the video engine in anim/ uses it):
 *
 *   tsx scripts/cas.ts --serve
 *
 * reads one JSON request per line on stdin and writes one JSON response per line on stdout:
 *   {"id": 1, "statements": ["a:=(3/4)", "string(a+1)"], "timeoutMs": 20000}
 *     -> {"id": 1, "ok": true, "results": [{"output", "error", "messages"}, ...], "ms": 3}
 *   {"id": 2, "expr": "solve(x^2=4,x)"}  -> {"id": 2, "ok": true, "output": "[-2,2]", "ms": 1}
 * Failures: {"id", "ok": false, "error", "message"}. The first line written is {"ready": true}
 * once Giac has started, so callers can wait for it. Giac starts once and stays warm.
 */
import { createInterface } from "node:readline";
import { casEval, casSession, getGiac, type CasResult } from "../src/lib/cas/giac";

async function serve() {
  const warm = await casEval("1");
  process.stdout.write(`${JSON.stringify(warm.ok ? { ready: true } : { ready: false, message: warm.message })}\n`);
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let request: { id?: unknown; statements?: unknown; expr?: unknown; timeoutMs?: unknown };
    try {
      request = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ id: null, ok: false, error: "input", message: "Invalid JSON" })}\n`);
      continue;
    }
    const timeoutMs = typeof request.timeoutMs === "number" ? request.timeoutMs : undefined;
    const reply = Array.isArray(request.statements)
      ? await casSession(request.statements.map(String), timeoutMs)
      : await casEval(String(request.expr ?? ""), timeoutMs);
    process.stdout.write(`${JSON.stringify({ id: request.id ?? null, ...reply })}\n`);
  }
  await getGiac().close();
}

async function readStdin(): Promise<string[]> {
  if (process.stdin.isTTY) return [];
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString("utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--serve")) return serve();
  const json = args.includes("--json");
  const t = args.indexOf("--timeout");
  const timeoutMs = t >= 0 ? Number(args[t + 1]) : undefined;
  const exprs = args.filter((a, i) => !a.startsWith("--") && !(t >= 0 && i === t + 1));
  if (!exprs.length) exprs.push(...(await readStdin()));
  if (!exprs.length) {
    console.error('Usage: npm run cas -- "solve(x^2=4,x)" [more expressions]  (or one per line on stdin)');
    process.exit(2);
  }

  const results: (CasResult & { input: string })[] = [];
  for (const input of exprs) results.push({ input, ...(await casEval(input, timeoutMs)) });
  await getGiac().close();

  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const r of results) {
      console.log(r.ok ? `${r.input}  =>  ${r.output}` : `${r.input}  =>  ERROR (${r.error}): ${r.message}`);
    }
  }
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
