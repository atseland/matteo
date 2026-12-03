/**
 * What the chat route may write to the server log about a failure: a kind and a status, never the provider's message
 * (it can quote the student's text, a key or a token) and never a whole error object.
 */

/** Short, safe description of a model failure given as the provider's error text, e.g. "status=429 kind=rate_limit". */
export function describeFailure(text: string | undefined): string {
  const message = text ?? "";
  const status = /\b([45]\d\d)\b/.exec(message)?.[1];
  const kind = /401|403|unauthori[sz]ed|invalid.*(api key|token)|expired|refresh/i.test(message)
    ? "auth"
    : /429|rate limit|quota|usage limit|insufficient/i.test(message)
      ? "rate_limit"
      : /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|fetch failed/i.test(message)
        ? "network"
        : "other";
  return `${status ? `status=${status} ` : ""}kind=${kind}`;
}

/** The type of an exception and its short error code (like "ECONNRESET"), without its message or stack. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "non-error";
  const code = (error as { code?: unknown }).code;
  const safeCode = typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? ` code=${code}` : "";
  return `${error.name}${safeCode}`;
}
