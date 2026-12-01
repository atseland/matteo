import { query } from "@/lib/db";
import { embedQuery, toPgVector } from "./embedding";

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
 * Hybrid search (vector + Norwegian full-text, merged with RRF) against
 * content_chunks. The ranking itself lives in the match_content_chunks SQL
 * function (db/migrations/002_app.sql).
 */
export async function hybridSearch(
  text: string,
  matchCount = 5
): Promise<SearchResult[]> {
  const embedding = await embedQuery(text);
  return query<SearchResult>(
    "SELECT * FROM match_content_chunks($1::vector, $2, $3)",
    [toPgVector(embedding), text, matchCount]
  );
}
