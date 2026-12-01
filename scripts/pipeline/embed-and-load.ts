/**
 * Collect processed chunks, embed them locally and load them into Postgres.
 */
import fs from "node:fs";
import path from "node:path";
import { getPool } from "../../src/lib/db";
import { replaceChunks, type ChunkInput } from "../db/chunks";
import { CURRICULUM_PROCESSED_DIR, EXAMS_PROCESSED_DIR } from "./config";
import type { CurriculumChunk, ExamChunk } from "./schemas";

function readChunkFiles<T>(dir: string): { file: string; chunks: T[] }[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith("_chunks.json"))
    .sort()
    .map((file) => ({ file, chunks: JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) }));
}

function collectChunks(): ChunkInput[] {
  const curriculum = readChunkFiles<CurriculumChunk>(CURRICULUM_PROCESSED_DIR).flatMap(
    ({ file, chunks }) => {
      const chapter = `Kap${file.match(/Kap(\d+)/)?.[1] ?? "?"}`;
      return chunks.map((c) => ({ subject: "R1", chapter, exam_metadata: null, ...c }));
    }
  );
  const exams = readChunkFiles<ExamChunk>(EXAMS_PROCESSED_DIR).flatMap(({ chunks }) =>
    chunks.map((c) => ({ subject: "R1", chapter: "Eksamen", ...c }))
  );
  return [...curriculum, ...exams];
}

export async function embedAndLoad(): Promise<void> {
  console.log("\n--- Embed and Load ---");
  const chunks = collectChunks();
  if (chunks.length === 0) {
    throw new Error("No chunks found. Run pipeline:curriculum and pipeline:exams first.");
  }

  const typeCounts: Record<string, number> = {};
  for (const c of chunks) typeCounts[c.content_type] = (typeCounts[c.content_type] ?? 0) + 1;
  console.log(`  Collected ${chunks.length} chunks`, typeCounts);

  const inserted = await replaceChunks("R1", chunks);
  console.log(`  ✓ ${inserted} chunks loaded into Postgres`);
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  embedAndLoad()
    .then(() => getPool().end())
    .catch((err) => {
      console.error("Embed and load failed:", err);
      process.exit(1);
    });
}
