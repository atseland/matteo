/**
 * Opper, for the supporting models that never talk to the student: embeddings, reranking and the annotation model.
 * They run on the server's own key (OPPER_API_KEY), so every student shares one vector space and one behaviour (see
 * CLAUDE.md). Send only the text a task needs, never anything about the user.
 *
 * In development, give the key to one process from the keychain, never to the shell:
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run kg:load
 */
const OPPER_API = "https://api.opper.ai";
const RETRIES = 4;

export class OpperError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string
  ) {
    super(message);
  }
}

/**
 * A short, safe description of a failed call for the log: what kind of error, the HTTP status, Opper's error code.
 * Never the response text or the request, which can hold what a student wrote or a key.
 */
export function describeOpperError(error: unknown): string {
  if (error instanceof OpperError) {
    return `OpperError status=${error.status ?? "none"}${error.code ? ` code=${error.code}` : ""}`;
  }
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Error codes that may be logged: a fixed list of known ones. A code is only kept when it is exactly one of these, so
 * free text and identifiers from the provider (request ids, model names, anything a student's text could end up in)
 * never reach the log, however short they are.
 */
const KNOWN_CODES: ReadonlySet<string> = new Set([
  "invalid_input",
  "invalid_request_error",
  "bad_request",
  "unauthorized",
  "authentication_error",
  "invalid_api_key",
  "forbidden",
  "permission_error",
  "not_found",
  "model_not_found",
  "rate_limit_exceeded",
  "rate_limited",
  "insufficient_quota",
  "insufficient_credits",
  "context_length_exceeded",
  "server_error",
  "overloaded_error",
  "service_unavailable",
  "timeout",
  "budget_exhausted",
  "aborted",
]);

/** The error code from a JSON error body, if it is on the list of known codes; anything else is dropped. */
function errorCode(text: string): string | undefined {
  try {
    const body = JSON.parse(text) as { error?: { code?: unknown; type?: unknown }; code?: unknown };
    for (const code of [body.error?.code, body.error?.type, body.code]) {
      if (typeof code === "string" && KNOWN_CODES.has(code)) return code;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function opperConfigured(): boolean {
  return Boolean(process.env.OPPER_API_KEY);
}

/**
 * Calls can be grouped in a session, so the cost of a whole run can be looked up afterwards. Set OPPER_SESSION to a
 * `sess_<uuid>` for scripts; requests in the app don't use one.
 */
function base(): string {
  const session = process.env.OPPER_SESSION;
  return session ? `${OPPER_API}/v3/session/${session}` : `${OPPER_API}/v3/compat`;
}

/**
 * Asked before every HTTP attempt, retries included, since each one is billed. Returning false stops the call with
 * the code "budget_exhausted" (see support-budget.ts, which the app's searches pass in).
 */
export type BeforeAttempt = () => Promise<boolean>;

async function post<T>(
  url: string,
  body: unknown,
  timeoutMs: number,
  beforeAttempt?: BeforeAttempt,
  signal?: AbortSignal
): Promise<T> {
  const key = process.env.OPPER_API_KEY;
  if (!key) throw new OpperError("OPPER_API_KEY is not set");
  let lastError: unknown;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    // Aborted (the answer was stopped or ran out of time): no further attempt is made, and none is billed.
    if (signal?.aborted) throw new OpperError("Opper call not made: aborted", undefined, "aborted");
    if (attempt > 0) await sleep(500 * 2 ** attempt + Math.random() * 250, signal);
    if (signal?.aborted) throw new OpperError("Opper call not made: aborted", undefined, "aborted");
    if (beforeAttempt && !(await beforeAttempt())) {
      throw new OpperError("Opper call not made: the paid-call budget is used up", undefined, "budget_exhausted");
    }
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return (await response.json()) as T;
      // The body isn't kept: it can echo the request. Only the status and a short error code are.
      const code = errorCode((await response.text()).slice(0, 2000));
      lastError = new OpperError(
        `Opper request failed with status ${response.status}${code ? ` (${code})` : ""}`,
        response.status,
        code
      );
      // Rate limits and server errors are worth another try; a bad request is not.
      if (response.status !== 429 && response.status < 500) throw lastError;
    } catch (error) {
      if (signal?.aborted) throw new OpperError("Opper call aborted", undefined, "aborted");
      if (error instanceof OpperError && error.status && error.status !== 429 && error.status < 500) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new OpperError(String(lastError));
}

/** Wait `ms`, or less if `signal` aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

const EMBED_BATCH = 64;

/** Embed texts with `model`, in batches. Vectors come back in the order of `texts`. */
export async function embed(
  model: string,
  texts: string[],
  timeoutMs = 60_000,
  beforeAttempt?: BeforeAttempt,
  signal?: AbortSignal
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const { data } = await post<{ data: { index: number; embedding: number[] }[] }>(
      `${base()}/embeddings`,
      { model, input: batch },
      timeoutMs,
      beforeAttempt,
      signal
    );
    if (data.length !== batch.length) throw new OpperError(`expected ${batch.length} embeddings, got ${data.length}`);
    for (const item of [...data].sort((a, b) => a.index - b.index)) out.push(item.embedding);
  }
  return out;
}

/** Score `documents` against `query`. Returns the top `topN`, best first, with their index in `documents`. */
export async function rerank(
  model: string,
  query: string,
  documents: string[],
  topN = documents.length,
  timeoutMs = 15_000,
  beforeAttempt?: BeforeAttempt,
  signal?: AbortSignal
): Promise<{ index: number; score: number }[]> {
  if (documents.length === 0) return [];
  const { results } = await post<{ results: { index: number; relevance_score: number }[] }>(
    `${OPPER_API}/v3/rerank`,
    { model, query, documents, top_n: topN },
    timeoutMs,
    beforeAttempt,
    signal
  );
  return results.map((r) => ({ index: r.index, score: r.relevance_score }));
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/**
 * One chat completion. Returns the text, what Opper says it cost (USD), and why it stopped. Reasoning models spend
 * part of `maxTokens` thinking, so leave room ("length" means the answer was cut off).
 */
export async function complete(
  model: string,
  messages: ChatMessage[],
  options: { maxTokens?: number; temperature?: number; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<{ text: string; cost: number; finishReason: string }> {
  const result = await post<{
    choices: { message: { content: string | null }; finish_reason?: string }[];
    cost?: number;
  }>(
    `${base()}/chat/completions`,
    {
      model,
      messages,
      max_tokens: options.maxTokens ?? 1000,
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    },
    options.timeoutMs ?? 120_000,
    undefined,
    options.signal
  );
  const choice = result.choices[0];
  return { text: choice?.message.content ?? "", cost: result.cost ?? 0, finishReason: choice?.finish_reason ?? "" };
}
