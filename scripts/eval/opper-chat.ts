/**
 * A pi provider for chat models through Opper's OpenAI-compatible endpoint, for the tutor eval only (free models for
 * a demo), and the app's demo tutor (src/lib/ai/demo.ts). The key comes from OPPER_API_KEY for the one process.
 */
import { createProvider, envApiKeyAuth, type Model, type Provider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { DEMO_MODEL } from "@/lib/ai/demo";

const BASE_URL = "https://api.opper.ai/v3/compat";

/** Opper models at price 0 that can chat with tools (modellvalg, 2026-12-02). */
const MODELS: { id: string; name: string; contextWindow: number }[] = [
  { id: "gemini/gemma-4-31b", name: "Gemma 4 31B (Opper)", contextWindow: 262_144 },
  { id: "gemini/gemma-4-26b-moe", name: "Gemma 4 26B MoE (Opper)", contextWindow: 262_144 },
  { id: "alephalpha/kolibri-1.1", name: "Kolibri 1.1 (Opper)", contextWindow: 128_000 },
  { id: "baidu:cn/ernie-5.5-flash-preview", name: "ERNIE 5.5 Flash preview (Opper)", contextWindow: 128_000 },
];

export function opperChatProvider(): Provider {
  const models = MODELS.map(
    (m): Model<"openai-completions"> => ({
      ...m,
      api: "openai-completions",
      provider: "opper",
      baseUrl: BASE_URL,
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      maxTokens: 8192,
    })
  );
  models.push(DEMO_MODEL);
  return createProvider({
    id: "opper",
    name: "Opper",
    auth: { apiKey: envApiKeyAuth("Opper", ["OPPER_API_KEY"]) },
    models,
    api: { "openai-completions": openAICompletionsApi() },
  });
}
