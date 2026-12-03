import { envInt } from "@/lib/env";
import { checkRateLimit } from "@/lib/rate-limit";

const DAY_MS = 24 * 60 * 60 * 1000;
const KEY = "opper-support:everyone";

/**
 * Paid calls to the supporting models (embeddings, reranking) on the server's Opper key per day, for everyone
 * together. They run for students with their own AI account too, and the `fagstoff` tool can search several times in
 * one answer, so the owner needs a ceiling of their own next to the demo tutor's. 0 turns the paid calls off.
 */
export function supportDailyLimit(): number {
  return envInt("OPPER_SUPPORT_DAILY_LIMIT", 3000);
}

/**
 * Takes one paid supporting-model call from today's budget (UTC day, counted in Postgres like the other limits).
 * False means "don't call Opper": the search then runs on text and the graph alone. Never throws, since a search
 * must not fail for the student because the counter did.
 */
export async function takeSupportCall(): Promise<boolean> {
  try {
    const limit = supportDailyLimit();
    if (limit === 0) return false;
    return (await checkRateLimit(KEY, limit, DAY_MS)).allowed;
  } catch (error) {
    console.error("[support-budget] could not take from the budget, searching without paid models:", error instanceof Error ? error.name : typeof error);
    return false;
  }
}
