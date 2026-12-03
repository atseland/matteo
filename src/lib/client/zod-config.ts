import { config } from "zod";

/**
 * Zod probes whether it may compile validators with `new Function`. The page's Content-Security-Policy forbids eval,
 * so the probe only produces a CSP report before Zod falls back. Turn the compiled path off in the browser instead.
 * Imported for its side effect, before anything that validates.
 */
config({ jitless: true });
