import path from "node:path";
import type { FeatureExtractionPipeline } from "@huggingface/transformers";

/**
 * Embeddings run locally with transformers.js (ONNX on CPU), so retrieval has
 * no per-request cost and needs no API key. multilingual-e5-small handles
 * Norwegian well and is small enough (~150 MB quantized) to load quickly.
 * The model is downloaded from Hugging Face on first use and cached on disk.
 */
export const EMBEDDING_MODEL = "Xenova/multilingual-e5-small";
export const EMBEDDING_DIMENSIONS = 384;

type EmbeddingKind = "query" | "passage";

const globalForEmbedding = globalThis as unknown as {
  embeddingExtractor?: Promise<FeatureExtractionPipeline>;
};

async function loadExtractor(): Promise<FeatureExtractionPipeline> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir =
    process.env.EMBEDDING_CACHE_DIR ?? path.join(process.cwd(), ".cache/models");
  return pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "q8" });
}

function getExtractor(): Promise<FeatureExtractionPipeline> {
  globalForEmbedding.embeddingExtractor ??= loadExtractor().catch((error) => {
    // Allow a retry on the next call instead of caching the failure.
    globalForEmbedding.embeddingExtractor = undefined;
    throw error;
  });
  return globalForEmbedding.embeddingExtractor;
}

/**
 * Embed texts. E5 models expect a "query: " or "passage: " prefix so that
 * questions and content land in comparable regions of the vector space.
 */
export async function embedTexts(
  texts: string[],
  kind: EmbeddingKind
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const extractor = await getExtractor();
  const output = await extractor(
    texts.map((text) => `${kind}: ${text}`),
    { pooling: "mean", normalize: true }
  );
  return output.tolist() as number[][];
}

export async function embedQuery(text: string): Promise<number[]> {
  const [embedding] = await embedTexts([text], "query");
  return embedding;
}

/** Serialize a vector in pgvector's text format. */
export function toPgVector(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}
