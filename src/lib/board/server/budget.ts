/**
 * One hard CAS budget per answer, shared by the board's checks and computations and the tutor's own CAS tool: each
 * call takes its share before it is scheduled, so an answer can never fill the shared Giac worker. A call over the
 * budget is answered at once with a failure, which the checks read as «can't tell» (the line shows without ✓); a
 * value the board needs and can't compute refuses its step. Nothing waits on a budget.
 */
import { envInt } from "@/lib/env";
import type { Cas } from "../cas";
import { giacCas } from "./giac";

export type CasBudget = {
  readonly limit: number;
  used(): number;
  remaining(): number;
  /** Takes `n` calls if that many are left; false (and nothing taken) otherwise. */
  take(n?: number): boolean;
};

/** CAS calls one answer may make in all (TUTOR_ANSWER_CAS_CALLS, default 120). */
export const answerCasCalls = () => envInt("TUTOR_ANSWER_CAS_CALLS", 120, { min: 1 });

export function casBudget(limit = answerCasCalls()): CasBudget {
  let used = 0;
  return {
    limit,
    used: () => used,
    remaining: () => Math.max(0, limit - used),
    take(n = 1) {
      if (used + n > limit) return false;
      used += n;
      return true;
    },
  };
}

export const OVER_BUDGET = "CAS-budsjettet for svaret er brukt opp";

/** A Cas that takes each call from the budget before it is scheduled, and fails at once when none is left. */
export function budgetedCas(cas: Cas, budget: CasBudget): Cas {
  return async (expr) => (budget.take(1) ? cas(expr) : { ok: false, message: OVER_BUDGET });
}

/**
 * The CAS for a code step of an answer (a gap's answer, an approved reading): each call takes from the answer's
 * budget, and Giac stops at the answer's deadline (`deadline`, in performance.now() milliseconds) or after `timeoutMs`.
 */
export function codeStepCas(budget: CasBudget, deadline: number, timeoutMs = 8000): Cas {
  // AbortSignal.timeout takes whole milliseconds only.
  const left = Math.max(1, Math.ceil(deadline - performance.now()));
  return budgetedCas(giacCas({ timeoutMs, signal: AbortSignal.timeout(left) }), budget);
}
