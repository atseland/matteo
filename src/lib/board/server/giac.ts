/**
 * The board's CAS on the server: Giac through casEval (src/lib/cas/giac.ts), one fresh state per expression. Server
 * only: Giac is GPL-3 and never runs in the student's browser.
 */
import { casEval } from "@/lib/cas/giac";
import type { Cas } from "../cas";

/** A Cas for the board's checks, with an optional deadline per call and a signal that stops the answer. */
export function giacCas(options: { timeoutMs?: number; signal?: AbortSignal } = {}): Cas {
  return async (expr) => {
    const res = await casEval(expr, options.timeoutMs, options.signal);
    return res.ok ? { ok: true, output: res.output } : { ok: false, message: res.message };
  };
}
