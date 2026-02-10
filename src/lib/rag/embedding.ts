import { embed } from "ai";
import { embeddingModel } from "@/lib/ai/models";

/** Generate a 1536-dimensional embedding for the given text. */
export async function generateEmbedding(text: string): Promise<number[]> {
  const { embedding } = await embed({
    model: embeddingModel,
    value: text,
  });
  return embedding;
}
