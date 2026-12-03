/**
 * The developer's subscriptions as tutor models for the evals (development only):
 * - GPT models (gpt-…) from ChatGPT, through the Codex CLI's login (~/.codex/auth.json), stored for a throwaway user:
 *   only the access token, never the refresh token, which OpenAI rotates on use and which would log Codex out. Nothing
 *   is printed of it; the caller deletes the user after the run (deleteEvalUser).
 * - Claude models (claude-…) from Claude, through the Claude Agent SDK on the Claude Code login (claude-agent.ts).
 * Which configurations may run at all: routes.ts.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createModels, type Models } from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { PgCredentialStore } from "../../src/lib/ai/credential-store";
import { createUserModels } from "../../src/lib/ai/providers";
import { query } from "../../src/lib/db";
import { claudeAgentProvider } from "./claude-agent";
import type { TutorRoute } from "./routes";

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

/** A throwaway user of its own for each run, so two runs never share (or delete) each other's login. */
export const evalUserId = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

/**
 * The tutor's models for these routes (routes.ts checked them): the Codex login stored for `userId`, the Claude Agent
 * SDK, or both. Call it inside the try whose finally deletes the user.
 */
export async function tutorModels(routes: ReadonlySet<TutorRoute>, userId: string): Promise<Models> {
  const models = (routes.has("openai-codex") ? await subscriptionModels(userId) : createModels()) as Models & { setProvider: (p: unknown) => void };
  if (routes.has("claude-agent")) models.setProvider(claudeAgentProvider());
  return models;
}
