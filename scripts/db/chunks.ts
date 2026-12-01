/**
 * Shared loader for content_chunks: embeds passages locally and inserts them
 * in one transaction, replacing existing chunks for the subject.
 */
import { withTransaction } from "../../src/lib/db";
import { embedTexts, toPgVector } from "../../src/lib/rag/embedding";

export type ChunkInput = {
  subject: string;
  chapter: string;
  topic: string;
  content_type: string;
  content: string;
  competency_goals: string[];
  exam_metadata: Record<string, unknown> | null;
};

const EMBEDDING_BATCH_SIZE = 32;

export async function replaceChunks(subject: string, chunks: ChunkInput[]): Promise<number> {
  const embeddings: number[][] = [];
  for (let i = 0; i < chunks.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = chunks.slice(i, i + EMBEDDING_BATCH_SIZE);
    // Including the topic gives short chunks more context to match against.
    embeddings.push(...(await embedTexts(batch.map((c) => `${c.topic}\n${c.content}`), "passage")));
    console.log(`    Embedded ${Math.min(i + EMBEDDING_BATCH_SIZE, chunks.length)}/${chunks.length}`);
  }

  await withTransaction(async (client) => {
    await client.query("DELETE FROM content_chunks WHERE subject = $1", [subject]);
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      await client.query(
        `INSERT INTO content_chunks
           (subject, chapter, topic, content_type, content, embedding, competency_goals, exam_metadata)
         VALUES ($1, $2, $3, $4, $5, $6::vector, $7, $8)`,
        [
          c.subject,
          c.chapter,
          c.topic,
          c.content_type,
          c.content,
          toPgVector(embeddings[i]),
          c.competency_goals,
          c.exam_metadata ? JSON.stringify(c.exam_metadata) : null,
        ]
      );
    }
  });

  return chunks.length;
}
