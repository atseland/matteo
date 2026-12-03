import {
  createModels,
  createProvider,
  envApiKeyAuth,
  type Api,
  type AuthContext,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { queryOne } from "@/lib/db";
import { envInt } from "@/lib/env";
import { opperConfigured } from "@/lib/opper";
import { checkRateLimit, windowStart, type RateLimitResult } from "@/lib/rate-limit";

/**
 * The demo tutor: students who haven't connected an AI account get gpt-6.1-terra (the tutor eval's choice,
 * evals/tutor-r1.results.md) through Opper on the server's key, so the app can be tried without an account. It is
 * the one exception to "the tutor speaks with the user's own credentials", by the owner's decision, and it is off
 * unless TUTOR_DEMO=1. A student who signs in with ChatGPT gets the same model on their own subscription.
 *
 * Only the conversation goes to Opper, never the student's identity. Answers are capped per student per day
 * (TUTOR_DEMO_DAILY_LIMIT; guests have their own, lower one), for all guests together
 * (TUTOR_GUEST_TOTAL_DAILY_LIMIT, so they can't use up the students' share) and for everyone together
 * (TUTOR_DEMO_TOTAL_DAILY_LIMIT), since the owner pays for them and anyone can sign up.
 */

export const DEMO_PROVIDER_ID = "opper";
const BASE_URL = "https://api.opper.ai/v3/compat";
/** Opper's route to the model; the EU route keeps the students' conversations in the EU. */
const DEMO_MODEL_ID = process.env.TUTOR_DEMO_MODEL || "azure:eu/gpt-6.1-terra";
export const DEMO_DAILY_LIMIT = envInt("TUTOR_DEMO_DAILY_LIMIT", 40);
/** Demo answers per day for all students together: about USD 0.0024 each, so 400 is about a dollar a day. */
export const DEMO_TOTAL_DAILY_LIMIT = envInt("TUTOR_DEMO_TOTAL_DAILY_LIMIT", 400);
/** Demo answers per day for all guests together; they also count towards the total above. */
export const GUEST_TOTAL_DAILY_LIMIT = envInt("TUTOR_GUEST_TOTAL_DAILY_LIMIT", 200);

export function demoEnabled(): boolean {
  return process.env.TUTOR_DEMO === "1" && opperConfigured();
}

export const DEMO_MODEL_NAME = "GPT-6.1 Terra (demo)";
const DAY_MS = 24 * 60 * 60 * 1000;

export const DEMO_MODEL: Model<"openai-completions"> = {
  id: DEMO_MODEL_ID,
  name: DEMO_MODEL_NAME,
  api: "openai-completions",
  provider: DEMO_PROVIDER_ID,
  baseUrl: BASE_URL,
  reasoning: true,
  thinkingLevelMap: { off: "none", minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
  input: ["text", "image"],
  // Opper's price for the EU route (USD per million tokens), for the usage log.
  cost: { input: 1.2, output: 6, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 272_000,
  maxTokens: 32_000,
};

/** The server's Opper key, and nothing else from the environment or the disk. */
const OPPER_KEY_ONLY: AuthContext = {
  env: async (name) => (name === "OPPER_API_KEY" ? process.env.OPPER_API_KEY : undefined),
  fileExists: async () => false,
};

/** pi's Models with only the demo model, on the server's Opper key. */
export function createDemoModels(): { models: Models; model: Model<Api> } {
  const models = createModels({ authContext: OPPER_KEY_ONLY });
  models.setProvider(
    createProvider({
      id: DEMO_PROVIDER_ID,
      name: "Opper",
      auth: { apiKey: envApiKeyAuth("Opper", ["OPPER_API_KEY"]) },
      models: [DEMO_MODEL],
      api: { "openai-completions": openAICompletionsApi() },
    })
  );
  return { models, model: DEMO_MODEL };
}

/**
 * Counts one demo answer for the student and for everyone; refused once the student has had today's, or all students
 * together have (per calendar day, UTC). A guest has their own daily limit (`guestDailyLimit`) and also counts towards
 * the one all guests share. `scope` says which limit refused it.
 */
export async function takeDemoAnswer(
  userId: string,
  { guestDailyLimit }: { guestDailyLimit?: number } = {}
): Promise<
  | { allowed: true; /** What was counted, to give back if nothing comes of it. */ taken: DemoTaken }
  | (Extract<RateLimitResult, { allowed: false }> & { scope?: "student" | "guests" | "everyone" })
> {
  const day = windowStart(Date.now(), DAY_MS);
  const own = await checkRateLimit(`demo:${userId}`, guestDailyLimit ?? DEMO_DAILY_LIMIT, DAY_MS);
  if (!own.allowed) return { ...own, scope: "student" };
  // Before everyone's count, so a guest who is refused here uses none of it.
  if (guestDailyLimit !== undefined) {
    const guests = await checkRateLimit("demo:guests", GUEST_TOTAL_DAILY_LIMIT, DAY_MS);
    if (!guests.allowed) return { ...guests, scope: "guests" };
  }
  const all = await checkRateLimit("demo:everyone", DEMO_TOTAL_DAILY_LIMIT, DAY_MS);
  if (!all.allowed) return { ...all, scope: "everyone" };
  const keys = [`demo:${userId}`, ...(guestDailyLimit !== undefined ? ["demo:guests"] : []), "demo:everyone"];
  return { allowed: true, taken: { keys, day } };
}

/** The counts one demo answer took: the keys, and the day they were counted on. */
export type DemoTaken = { keys: string[]; day: number };

/**
 * Gives a demo answer back when nothing came of it (code turned the press down before the tutor answered): each count
 * it took, on the day it took it, never below nothing.
 */
export async function giveBackDemoAnswer(taken: DemoTaken | null): Promise<void> {
  if (!taken) return;
  await queryOne(
    `UPDATE rate_limits SET count = count - 1
     WHERE key = ANY($1) AND window_start = to_timestamp($2 / 1000.0) AND count > 0`,
    [taken.keys, taken.day]
  );
}

/** Today's count under a demo key; reading it takes nothing. */
async function countedToday(key: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    "SELECT count FROM rate_limits WHERE key = $1 AND window_start = to_timestamp($2 / 1000.0)",
    [key, windowStart(Date.now(), DAY_MS)]
  );
  return row?.count ?? 0;
}

/** How many of today's demo answers the student has left (the sidebar's «Demo: N av M svar igjen i dag»). */
export async function demoAnswersLeft(userId: string, dailyLimit = DEMO_DAILY_LIMIT): Promise<number> {
  return Math.max(0, dailyLimit - (await countedToday(`demo:${userId}`)));
}

/**
 * Whether all students together have had today's demo answers, whatever one student has left; for a guest, also
 * whether all guests together have had theirs.
 */
export async function demoUsedUpForEveryone({ guest = false }: { guest?: boolean } = {}): Promise<boolean> {
  if ((await countedToday("demo:everyone")) >= DEMO_TOTAL_DAILY_LIMIT) return true;
  return guest && (await countedToday("demo:guests")) >= GUEST_TOTAL_DAILY_LIMIT;
}
