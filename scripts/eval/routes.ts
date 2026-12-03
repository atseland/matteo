/**
 * Which routes the evals may run the tutor on, and what of a failure they may record. Pure: the runners check every
 * configuration before any setup, and store and print only a fixed failure code.
 *
 * The tutor runs only on the developer's own subscriptions: GPT through the Codex login (subscription.ts) and Claude
 * through the Claude Agent SDK (claude-agent.ts). No key-based route (OpenRouter, Opper, a provider's API key): the
 * server's Opper key is for the supporting models (retrieval, the judge), never for the tutor.
 */
import type { ThinkingLevel } from "@earendil-works/pi-ai";

export type TutorRoute = "openai-codex" | "claude-agent";

export const isClaude = (model: string) => model.startsWith("claude-");

/**
 * A configuration is `<model>[:<effort>]`: `claude-…` through the Claude subscription, `gpt-…` or `codex-…` through
 * the ChatGPT subscription. Anything else, such as `or/…` or `op/…`, is refused.
 */
export function parseConfig(config: string): { provider: TutorRoute; modelId: string; effort?: ThinkingLevel } {
  const match = /^(.*):(minimal|low|medium|high|xhigh)$/.exec(config);
  const model = match ? match[1] : config;
  const effort = match ? (match[2] as ThinkingLevel) : undefined;
  if (/^claude-[\w.-]+$/.test(model)) return { provider: "claude-agent", modelId: model, effort };
  if (/^(gpt|codex)-[\w.-]+$/.test(model)) return { provider: "openai-codex", modelId: model, effort };
  throw new Error(
    `«${config}»: the tutor runs only on the developer's subscriptions (gpt-… through the Codex login, claude-… through the Claude Agent SDK), never on a key`
  );
}

/** Every configuration checked at once, before the runner sets anything up. */
export function parseConfigs(configs: readonly string[]): ReturnType<typeof parseConfig>[] {
  return configs.map(parseConfig);
}

/** What may be recorded of a failed answer: a provider's error text can quote the prompt or the account. */
export const FAILURE_CODES = ["no_model", "rate_limit", "auth", "timeout", "aborted", "overloaded", "context", "error"] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export function failureCode(error: unknown): FailureCode {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (/\bno model\b/i.test(text)) return "no_model";
  if (/\b429\b|rate.?limit|capacity|quota|usage limit/i.test(text)) return "rate_limit";
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|expired|invalid.{0,20}(token|key|credential)/i.test(text)) return "auth";
  if (/timed?.?out|ETIMEDOUT|deadline/i.test(text)) return "timeout";
  if (/abort/i.test(text)) return "aborted";
  if (/\b5\d\d\b|overloaded|unavailable/i.test(text)) return "overloaded";
  if (/context.{0,20}(length|window)|too long|maximum.{0,20}tokens/i.test(text)) return "context";
  return "error";
}
