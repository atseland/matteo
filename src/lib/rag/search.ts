import { createClient } from "@/lib/supabase/server";
import { generateEmbedding } from "./embedding";

export type SearchResult = {
  id: string;
  subject: string;
  chapter: string;
  topic: string;
  content_type: string;
  content: string;
  competency_goals: string[];
  exam_metadata: Record<string, unknown> | null;
  similarity: number;
  rrf_score: number;
};

/**
 * Run hybrid search (vector + FTS with RRF re-ranking) against content_chunks.
 * Uses the `match_content_chunks` database function.
 */
export async function hybridSearch(
  query: string,
  matchCount: number = 5
): Promise<SearchResult[]> {
  const supabase = await createClient();
  const queryEmbedding = await generateEmbedding(query);

  const { data, error } = await supabase.rpc("match_content_chunks", {
    query_embedding: queryEmbedding,
    query_text: query,
    match_count: matchCount,
  });

  if (error) {
    throw new Error(`Hybrid search failed: ${error.message}`);
  }

  return (data ?? []) as SearchResult[];
}
