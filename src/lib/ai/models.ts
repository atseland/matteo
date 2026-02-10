import { gateway } from "ai";

/** GPT-OSS-120B — text chat with reasoning effort set to medium */
export const chatModel = gateway("openai/gpt-oss-120b");

/** Gemini 3 Flash — multimodal image analysis */
export const imageModel = gateway("google/gemini-3-flash");

/** OpenAI text-embedding-3-small — 1536 dimensions */
export const embeddingModel = gateway.textEmbeddingModel(
  "openai/text-embedding-3-small"
);
