/**
 * Where an answer's time goes: milliseconds from the moment the request came in to each stage, and the parts of the
 * search. What is logged and handed to the eval is numbers and fixed codes only, never the student's text, the
 * curriculum text or the model's.
 *
 * Stages, in the order they normally happen:
 * - retrievalStart / retrievalEnd: the search for curriculum (embedding at Opper + the database), or its reuse;
 * - modelRequest: the first model request is sent;
 * - firstToken: the model's first text;
 * - firstText: the first sentence in the chat (the board's first `si`, or the first text without the board);
 * - firstStepLine: the model has written the first board step's line (code checks and stores it next);
 * - firstStep: the first board content is committed (stored and sent): a step, or the first part of one shown action
 *   by action;
 * - firstFullStep: the first step the model wrote is shown whole;
 * - done: the answer is finished (and saved, in the route).
 */
export const STAGES = ["retrievalStart", "retrievalEnd", "modelRequest", "firstToken", "firstText", "firstStepLine", "firstStep", "firstFullStep", "done"] as const;
export type Stage = (typeof STAGES)[number];

/** The parts of the search (see src/lib/rag/turn-retrieval.ts): fixed codes and milliseconds. */
export type RetrievalParts = {
  /** full: with the embedding; lexical: text and graph only; reused: the previous answer's units; skipped; failed. */
  mode: "full" | "lexical" | "reused" | "skipped" | "failed";
  /**
   * Where the query embedding came from: cache (the same question earlier), a call still running, Opper; or why there
   * was none: late (past the budget), busy (too many calls running), failed, none (no key).
   */
  embedding?: "cache" | "pending" | "opper" | "late" | "busy" | "failed" | "none";
  /** Time waiting for the embedding. */
  embedMs?: number;
  /** Time in the database. */
  dbMs?: number;
};

export type AnswerTimings = Partial<Record<Stage, number>> & { retrieval?: RetrievalParts };

export class AnswerClock {
  private readonly marks: Partial<Record<Stage, number>> = {};
  private parts: RetrievalParts | undefined;

  /** `t0` is when the request came in (performance.now()). */
  constructor(readonly t0: number = performance.now()) {}

  /** Milliseconds since t0, now. */
  elapsed(at: number = performance.now()): number {
    return Math.max(0, Math.round(at - this.t0));
  }

  /** Marks a stage the first time it happens (later marks of the same stage are ignored); returns its time. */
  mark(stage: Stage, at?: number): number {
    return (this.marks[stage] ??= this.elapsed(at));
  }

  /** Sets a stage's time measured elsewhere (ms since t0), if it isn't marked yet. */
  record(stage: Stage, ms: number | undefined): void {
    if (ms !== undefined && Number.isFinite(ms)) this.marks[stage] ??= Math.max(0, Math.round(ms));
  }

  at(stage: Stage): number | undefined {
    return this.marks[stage];
  }

  retrieval(parts: RetrievalParts): void {
    this.parts = parts;
  }

  summary(): AnswerTimings {
    const out: AnswerTimings = {};
    for (const stage of STAGES) if (this.marks[stage] !== undefined) out[stage] = this.marks[stage];
    if (this.parts) out.retrieval = { ...this.parts };
    return out;
  }

  /** One log line with the numbers (and the codes) only. */
  log(extra: Record<string, number | string | boolean | undefined> = {}): string {
    const { retrieval, ...stages } = this.summary();
    return `[tid] ${JSON.stringify({ ...stages, ...(retrieval ? { search: retrieval } : {}), ...extra })}`;
  }
}
