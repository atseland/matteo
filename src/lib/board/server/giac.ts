/**
 * The board's CAS on the server: Giac through casEval (src/lib/cas/giac.ts), one fresh state per expression. Server
 * only: Giac is GPL-3 and never runs in the student's browser.
 */
import { casEval } from "@/lib/cas/giac";
import { bounded, type Cas } from "../cas";

/**
 * A Cas for one request's board checks: at most `maxConcurrent` (default 2) of its calls are in Giac's shared queue
 * at once, so one student's steps can't turn away another's. Make one per request.
 */
export function giacCas(options: { timeoutMs?: number; signal?: AbortSignal; maxConcurrent?: number } = {}): Cas {
  return bounded(async (expr) => {
    const res = await casEval(expr, options.timeoutMs, options.signal);
    return res.ok ? { ok: true, output: res.output } : { ok: false, message: res.message };
  }, options.maxConcurrent ?? 2);
}
