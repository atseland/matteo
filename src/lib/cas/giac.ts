import { existsSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { envInt } from "@/lib/env";

/**
 * Giac CAS on the server, for agents and the tutor to check mathematics instead of computing by hand.
 *
 * Giac (GPL-3, Bernard Parisse) is fetched by `scripts/fetch-giac.sh` to vendor/giac/ and is not part
 * of the repository. It runs in a worker thread: one call at a time, each with a hard deadline. When a
 * call times out or the instance crashes, the worker is terminated and a fresh one is started for the
 * next call, so no input can hang the server. Every call starts from `restart`, so calls are independent.
 *
 * Input is Giac syntax, e.g. `solve(x^2-5x+6=0,x)`, `diff(ln(x)^2,x)`, `limit((x^2-4)/(x-2),x,2)`,
 * `factor(x^3-x)`, `simplify(...)`, `int(x*e^x,x)`. Several statements can be separated by `;`
 * (`f(x):=x^2;f(3)`); the result then lists the value of each statement, separated by commas.
 *
 * Giac is lenient: it closes missing parentheses and treats unknown functions symbolically
 * (`foo(3)` stays `foo(3)`). So the input is checked for balanced brackets first, and parsed through
 * Giac's `expr("...")` so incomplete input (`1+`, `x:=`) is reported instead of giving `undef`.
 */

export type CasResult =
  | { ok: true; output: string; ms: number }
  | { ok: false; error: CasError; message: string; ms: number };

/**
 * - `giac`: Giac rejected the input (syntax error, wrong arguments). The message is Giac's.
 * - `timeout`: no answer within the deadline; the instance was replaced.
 * - `crash`: the instance failed; it was replaced.
 * - `unavailable`: Giac is not installed (run `scripts/fetch-giac.sh`) or could not start.
 * - `input`: the expression is empty or too long.
 * - `busy`: the queue of waiting calculations is full (`CAS_MAX_QUEUE`); the call was turned away at once.
 * - `aborted`: the caller's signal aborted (the answer was stopped or ran out of time) before the call ran.
 */
export type CasError = "giac" | "timeout" | "crash" | "unavailable" | "input" | "busy" | "aborted";

/** How many calculations may be queued or running at once; further calls are turned away at once. */
export function maxQueue(): number {
  return envInt("CAS_MAX_QUEUE", 8, { min: 1 });
}

type Failure = { ok: false; error: CasError; message: string; ms: number };

const ABORTED: Failure = { ok: false, error: "aborted", message: "The answer was stopped; the calculation was not run.", ms: 0 };

export const MAX_EXPRESSION_LENGTH = 4000;
export const DEFAULT_TIMEOUT_MS = 10_000;
const STARTUP_TIMEOUT_MS = 30_000;

type StatementResult = { output: string; messages: string[] };

type WorkerMessage =
  | { type: "ready"; ms: number }
  | { type: "result"; id: number; results: StatementResult[]; ms: number }
  | { type: "error"; id: number; message: string; ms: number };

/**
 * A session: statements evaluated in order in one fresh Giac state, so definitions carry over
 * (`a:=(3/4)` then `string(a+1)`). Each statement has its raw Giac output, Giac's error message if it
 * failed, and what Giac printed (step-by-step output, warnings).
 */
export type SessionResult =
  | {
      ok: true;
      results: { output: string; error: string | null; messages: string[] }[];
      ms: number;
    }
  | { ok: false; error: CasError; message: string; ms: number };

export const MAX_SESSION_STATEMENTS = 500;

// Paths are resolved at runtime from the project root. The turbopackIgnore comments keep the
// bundler from tracing the whole project directory through these dynamic paths.
export function giacPath(): string {
  return process.env.GIAC_PATH ?? path.join(/* turbopackIgnore: true */ process.cwd(), "vendor/giac/giacwasm.js");
}

function workerPath(): string {
  return process.env.GIAC_WORKER ?? path.join(/* turbopackIgnore: true */ process.cwd(), "src/lib/cas/giac-worker.mjs");
}

/** Giac reports errors as text in the result ("GIAC_ERROR: ...") instead of throwing. */
function giacError(output: string): string | null {
  const text = output.trim();
  if (/^GIAC_ERROR:/.test(text)) {
    return text
      .replace(/^GIAC_ERROR:\s*/, "")
      .replace(/Syntax compatibility mode \w+\.\s*/, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (/^"?(Error|Erreur)\b/i.test(text)) return text.replace(/^"|"$/g, "");
  // An empty sequence usually means a call without arguments, like "sin(".
  if (text === "seq[]") return "Empty result: check the syntax (missing argument or parenthesis?).";
  return null;
}

/** Giac silently closes missing brackets, which can change the meaning; refuse unbalanced input. */
export function unbalanced(expr: string): string | null {
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const stack: string[] = [];
  let inString = false;
  let prev = "";
  for (const ch of expr) {
    if (ch === '"' && prev !== "\\") inString = !inString;
    prev = ch;
    if (inString) continue;
    if (ch === "(" || ch === "[" || ch === "{") stack.push(ch);
    else if (ch in pairs) {
      if (stack.pop() !== pairs[ch]) return `Unmatched "${ch}".`;
    }
  }
  return stack.length ? `Missing closing bracket for "${stack[stack.length - 1]}".` : null;
}

/** Readable output: Giac prints lists as "list[2,3]". */
function tidy(output: string): string {
  return output.replace(/\blist\[/g, "[").trim();
}

class GiacEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private tail: Promise<unknown> = Promise.resolve();
  /** Calls queued or running. */
  private jobs = 0;
  private pending = new Map<number, (msg: WorkerMessage) => void>();

  /** Runs one expression. Calls are queued, so they never overlap; `timeoutMs` covers the time in the queue too. */
  evaluate(expr: string, timeoutMs = DEFAULT_TIMEOUT_MS, signal?: AbortSignal): Promise<CasResult> {
    return this.enqueue(timeoutMs, signal, (deadline) => this.run(expr, deadline));
  }

  /** Runs several statements in one session (see SessionResult). Queued like `evaluate`. */
  session(statements: string[], timeoutMs = DEFAULT_TIMEOUT_MS, signal?: AbortSignal): Promise<SessionResult> {
    return this.enqueue(timeoutMs, signal, (deadline) => this.runSession(statements, deadline));
  }

  /**
   * One call at a time. The queue is bounded: when `maxQueue()` calls are queued or running, a new one is turned
   * away at once. The deadline starts when the call is made, so a call that waits too long gives up in the queue
   * without ever running. The job gets the absolute deadline and works out what is left when it sends the work,
   * starting Giac included.
   */
  private enqueue<T>(
    timeoutMs: number,
    signal: AbortSignal | undefined,
    job: (deadline: number) => Promise<T>
  ): Promise<T | Failure> {
    if (signal?.aborted) return Promise.resolve(ABORTED);
    if (this.jobs >= maxQueue()) {
      return Promise.resolve<Failure>({
        ok: false,
        error: "busy",
        message: "The CAS is busy: too many calculations are waiting. Try again in a moment.",
        ms: 0,
      });
    }
    this.jobs++;
    const deadline = performance.now() + timeoutMs;
    return new Promise<T | Failure>((resolve, reject) => {
      let state: "waiting" | "running" | "done" = "waiting";
      const leave = () => {
        if (state === "done") return;
        state = "done";
        this.jobs--;
      };
      // Stopped or out of time while waiting: the call leaves the queue and never runs.
      const onAbort = () => {
        if (state !== "waiting") return;
        clearTimeout(timer);
        leave();
        resolve(ABORTED);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => {
        if (state !== "waiting") return;
        signal?.removeEventListener("abort", onAbort);
        leave();
        resolve({
          ok: false,
          error: "timeout",
          message: `No turn within ${timeoutMs} ms: other calculations were ahead in the queue. Nothing was run.`,
          ms: Math.round(timeoutMs),
        });
      }, timeoutMs);
      const run = this.tail.then(async () => {
        if (state !== "waiting") return; // gave up while waiting
        state = "running";
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        try {
          resolve(signal?.aborted ? ABORTED : await job(deadline));
        } catch (error) {
          reject(error);
        } finally {
          leave();
        }
      });
      this.tail = run.catch(() => undefined);
    });
  }

  /** Stop the worker (tests and scripts call this so the process can exit). */
  async close(): Promise<void> {
    await this.tail;
    await this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    if (!existsSync(giacPath())) {
      return Promise.reject(new Error(`Giac is not installed at ${giacPath()}. Run scripts/fetch-giac.sh.`));
    }
    const worker = new Worker(/* turbopackIgnore: true */ workerPath(), { workerData: { giacPath: giacPath() } });
    worker.unref();
    this.worker = worker;
    this.ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Giac did not start in time")), STARTUP_TIMEOUT_MS);
      worker.on("message", (msg: WorkerMessage) => {
        if (msg.type === "ready") {
          clearTimeout(timer);
          resolve();
        } else {
          this.pending.get(msg.id)?.(msg);
        }
      });
      worker.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
        this.fail(`Giac crashed: ${err.message}`);
      });
      worker.on("exit", () => {
        clearTimeout(timer);
        if (this.worker === worker) this.discard();
        this.fail("Giac stopped");
      });
    });
    // A failed start is retried on the next call.
    this.ready.catch(() => this.discard());
    return this.ready;
  }

  private fail(message: string) {
    for (const resolve of this.pending.values()) {
      resolve({ type: "error", id: -1, message, ms: 0 });
    }
    this.pending.clear();
  }

  private discard() {
    const worker = this.worker;
    this.worker = null;
    this.ready = null;
    void worker?.terminate();
  }

  /** Send statements to the worker; handles the deadline and replacing a broken instance. */
  private async request(
    statements: string[],
    deadline: number
  ): Promise<{ ok: true; results: StatementResult[] } | { ok: false; error: CasError; message: string }> {
    const late = { ok: false, error: "timeout", message: "No answer before the deadline; the computation was not run." } as const;

    // Starting Giac counts against the deadline too. A start that outlasts it carries on for the next call.
    const started = await new Promise<"ready" | "late" | Error>((resolve) => {
      const timer = setTimeout(() => resolve("late"), Math.max(0, deadline - performance.now()));
      this.start().then(
        () => (clearTimeout(timer), resolve("ready")),
        (error: Error) => (clearTimeout(timer), resolve(error))
      );
    });
    if (started === "late") return late;
    if (started !== "ready") return { ok: false, error: "unavailable", message: started.message };

    // What is left of the deadline is worked out now, as the job is sent.
    const timeoutMs = Math.floor(deadline - performance.now());
    if (timeoutMs <= 0) return late;

    const id = this.nextId++;
    const worker = this.worker!;
    const msg = await new Promise<WorkerMessage | "timeout">((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve("timeout");
      }, timeoutMs);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(m);
      });
      worker.postMessage({ id, statements });
    });

    if (msg === "timeout") {
      this.discard();
      return { ok: false, error: "timeout", message: "No answer before the deadline; the computation was stopped." };
    }
    if (msg.type === "error") {
      this.discard();
      return { ok: false, error: "crash", message: msg.message };
    }
    if (msg.type !== "result") return { ok: false, error: "crash", message: "Unexpected message from Giac" };
    return { ok: true, results: msg.results };
  }

  private async run(expr: string, deadline: number): Promise<CasResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const input = expr.trim();
    const problem = checkInput(input);
    if (problem) return { ok: false, error: "input", message: problem, ms: 0 };

    const reply = await this.request([parsed(input)], deadline);
    if (!reply.ok) return { ...reply, ms: elapsed() };
    const output = reply.results[0].output;
    const giacProblem = giacError(output);
    if (giacProblem) return { ok: false, error: "giac", message: giacProblem, ms: elapsed() };
    return { ok: true, output: tidy(output), ms: elapsed() };
  }

  private async runSession(statements: string[], deadline: number): Promise<SessionResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    if (statements.length === 0 || statements.length > MAX_SESSION_STATEMENTS) {
      return { ok: false, error: "input", message: "A session needs 1 to 500 statements.", ms: 0 };
    }
    for (const [i, statement] of statements.entries()) {
      const problem = checkInput(statement.trim());
      if (problem) return { ok: false, error: "input", message: `Statement ${i + 1}: ${problem}`, ms: 0 };
    }

    const reply = await this.request(statements.map((st) => parsed(st.trim())), deadline);
    if (!reply.ok) return { ...reply, ms: elapsed() };
    return {
      ok: true,
      results: reply.results.map((r) => ({ output: r.output, error: giacError(r.output), messages: r.messages })),
      ms: elapsed(),
    };
  }
}

function checkInput(input: string): string | null {
  if (!input || input.length > MAX_EXPRESSION_LENGTH) return "Empty or too long expression.";
  return unbalanced(input);
}

/** Parse through expr("...") so incomplete input gives a parse error instead of "undef". */
function parsed(input: string): string {
  return `expr("${input.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}")`;
}

const globalForGiac = globalThis as unknown as { giacEngine?: GiacEngine };

/** The shared engine; the first call starts Giac (a few seconds). */
export function getGiac(): GiacEngine {
  return (globalForGiac.giacEngine ??= new GiacEngine());
}

export function casEval(expr: string, timeoutMs?: number, signal?: AbortSignal): Promise<CasResult> {
  return getGiac().evaluate(expr, timeoutMs, signal);
}

export function casSession(statements: string[], timeoutMs?: number, signal?: AbortSignal): Promise<SessionResult> {
  return getGiac().session(statements, timeoutMs, signal);
}
