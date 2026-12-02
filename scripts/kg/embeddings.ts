/**
 * Embeddings for scripts, cached on disk per model (data/cache/embeddings/, gitignored with the rest of data/), so a
 * reload or an eval only pays for text that changed.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { embed } from "../../src/lib/opper";
import { ROOT } from "../env";

const DIR = path.join(ROOT, "data/cache/embeddings");

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);
const file = (model: string) => path.join(DIR, `${model.replace(/[^a-zA-Z0-9.-]+/g, "_")}.jsonl`);

async function readCache(model: string): Promise<Map<string, number[]>> {
  const cache = new Map<string, number[]>();
  if (!existsSync(file(model))) return cache;
  for (const line of (await readFile(file(model), "utf8")).split("\n")) {
    if (!line) continue;
    const { h, v } = JSON.parse(line) as { h: string; v: number[] };
    cache.set(h, v);
  }
  return cache;
}

/** Embed `texts` with `model`, from the cache where possible. Logs how many had to be fetched. */
export async function embedCached(model: string, texts: string[]): Promise<number[][]> {
  await mkdir(DIR, { recursive: true });
  const cache = await readCache(model);
  const missing = [...new Set(texts.filter((t) => !cache.has(hash(t))))];
  if (missing.length) {
    console.log(`  ${model}: embedding ${missing.length} of ${texts.length} texts`);
    const CHUNK = 256;
    for (let i = 0; i < missing.length; i += CHUNK) {
      const batch = missing.slice(i, i + CHUNK);
      const vectors = await embed(model, batch);
      await appendFile(file(model), batch.map((t, j) => JSON.stringify({ h: hash(t), v: vectors[j] })).join("\n") + "\n");
      batch.forEach((t, j) => cache.set(hash(t), vectors[j]));
    }
  }
  return texts.map((t) => cache.get(hash(t))!);
}
