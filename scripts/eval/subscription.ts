/**
 * The developer's subscriptions as tutor models for the evals (development only):
 * - GPT models (gpt-…) from ChatGPT, through the Codex CLI's login (~/.codex/auth.json), stored for a throwaway user:
 *   only the access token, never the refresh token, which OpenAI rotates on use and which would log Codex out. Nothing
 *   is printed of it; the caller deletes the user after the run (deleteEvalUser).
 * - Claude models (claude-…) from Claude, through the Claude Agent SDK on the Claude Code login (claude-agent.ts).
 */
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Models, ThinkingLevel } from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { PgCredentialStore } from "../../src/lib/ai/credential-store";
import { createUserModels } from "../../src/lib/ai/providers";
import { query } from "../../src/lib/db";

/** Models from the developer's ChatGPT subscription, through the Codex CLI's login (access token only). */
export async function subscriptionModels(userId: string): Promise<Models> {
  const auth = JSON.parse(await readFile(path.join(os.homedir(), ".codex/auth.json"), "utf8"));
  const access: string = auth.tokens.access_token;
  const claims = JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString());
  if (claims.exp * 1000 < Date.now() + 60 * 60 * 1000) throw new Error("The Codex login expires within the hour; run codex once to renew it.");
  await deleteEvalUser(userId);
  await query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Eval', $2, false)`, [userId, `${userId}@example.test`]);
  await new PgCredentialStore(userId).modify("openai-codex", async () => ({
    type: "oauth",
    access,
    refresh: "",
    expires: claims.exp * 1000 - 10 * 60 * 1000,
    accountId: claims["https://api.openai.com/auth"]?.chatgpt_account_id,
  }));
  const models = createUserModels(userId) as Models & { setProvider: (p: unknown) => void };
  models.setProvider(openaiCodexProvider());
  return models;
}

/** The throwaway user and (by cascade) its stored login. */
export async function deleteEvalUser(userId: string): Promise<void> {
  await query(`DELETE FROM "user" WHERE id = $1`, [userId]);
}

export const isClaude = (config: string) => config.startsWith("claude-");

/**
 * A configuration is `<model>[:<effort>]`. The model says where it runs: `or/<id>` through OpenRouter, `op/<id>`
 * through Opper (both with a key for the process: OPENROUTER_API_KEY, OPPER_API_KEY), `claude-…` through the Claude
 * subscription, anything else through the ChatGPT subscription. OpenRouter ids may contain a colon (`…:free`), so the
 * effort is only the last part when it names one.
 */
export function parseConfig(config: string): { provider: string; modelId: string; effort?: ThinkingLevel } {
  const match = /^(.*):(minimal|low|medium|high|xhigh)$/.exec(config);
  const model = match ? match[1] : config;
  const effort = match ? (match[2] as ThinkingLevel) : undefined;
  if (model.startsWith("or/")) return { provider: "openrouter", modelId: model.slice(3), effort };
  if (model.startsWith("op/")) return { provider: "opper", modelId: model.slice(3), effort };
  return { provider: isClaude(model) ? "claude-agent" : "openai-codex", modelId: model, effort };
}
