import { casEval } from "./giac";

/** Starts Giac with a trivial call, without waiting for it; one line in the log says how it went (no input in it). */
export function warmCas(): void {
  const started = performance.now();
  void casEval("1+1", 60_000)
    .then((res) => console.info(`[cas] warm: ${res.ok ? "ok" : res.error} in ${Math.round(performance.now() - started)} ms`))
    .catch(() => console.warn("[cas] warm: failed"));
}
