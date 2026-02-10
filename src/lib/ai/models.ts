import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

const openai = createOpenAI({
  apiKey: process.env.AI_GATEWAY_API_KEY,
  baseURL: process.env.AI_GATEWAY_URL,
});

const google = createGoogleGenerativeAI({
  apiKey: process.env.AI_GATEWAY_API_KEY,
  baseURL: process.env.AI_GATEWAY_URL,
});

/** GPT-OSS-120B — text chat with reasoning effort set to medium */
export const chatModel = openai("gpt-oss-120b");

/** Gemini 3 Flash — multimodal image analysis */
export const imageModel = google("gemini-3-flash");

/** OpenAI text-embedding-3-small — 1536 dimensions */
export const embeddingModel = openai.embedding("text-embedding-3-small");
