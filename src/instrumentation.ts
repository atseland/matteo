/**
 * Runs once when a server starts (Next.js instrumentation). It warms the CAS: the first answer's first board step
 * otherwise waits for Giac's worker and WebAssembly to start (about 1.5 s). Not awaited, so the server is ready at
 * once; a CAS that can't start (Giac not fetched) only says so, and the first call tries again as before.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV === "test") return;
  const { warmCas } = await import("./lib/cas/warm");
  warmCas();
}
