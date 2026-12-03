/**
 * Retrieval eval: run the questions in evals/retrieval-r1.yaml through retrieve() with different settings and
 * embedding models, and score the results against the graded relevant units. The database must be loaded with the
 * models' embeddings (npm run kg:load -- --models …).
 *
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run kg:eval
 *   ... npm run kg:eval -- --models deepinfra/BAAI/bge-m3 --configs vector,hybrid
 *   ... npm run kg:eval -- --write     also write the table to evals/retrieval-r1.results.md
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ROOT } from "../env";
import { getPool } from "../../src/lib/db";
import { EMBEDDING_MODELS, embeddingModel, type EmbeddingModel } from "../../src/lib/rag/models";
import { retrieve, type RetrieveOptions } from "../../src/lib/rag/retrieve";
import { embedCached } from "./embeddings";

const EvalFile = z.object({
  queries: z.array(
    z.object({
      id: z.string(),
      query: z.string(),
      kind: z.string(),
      relevant: z.record(z.string(), z.union([z.literal(1), z.literal(2)])),
    })
  ),
});
type Query = z.infer<typeof EvalFile>["queries"][number];

/**
 * The settings compared. "default" is what the app uses (retrieve() without options); the others vary one thing:
 * which searches run, how much text and graph matches count against the vector match, and reranking.
 */
const CONFIGS: Record<string, Omit<RetrieveOptions, "model" | "queryEmbedding">> = {
  default: {},
  text: { vector: false, text: true, graph: false },
  vector: { vector: true, text: false, graph: false },
  "vector+text": { vector: true, text: true, graph: false, weights: { text: 0.3 } },
  "vector+graph-0.25": { vector: true, text: false, graph: true, weights: { graph: 0.25 } },
  "vector+graph-0.5": { vector: true, text: false, graph: true, weights: { graph: 0.5 } },
  "vector+graph-1": { vector: true, text: false, graph: true, weights: { graph: 1 } },
  "graph-only": { vector: false, text: false, graph: true },
  "vector+rerank": { vector: true, text: false, graph: false, rerank: true },
  "vector+rerank-bge": { vector: true, text: false, graph: false, rerank: true, rerankModel: "berget/bge-reranker-v2-m3" },
  "vector+graph+rerank": { vector: true, text: false, graph: true, rerank: true },
};
const K = 5;

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** Graded relevance at the top K, against the best possible order of the relevant units. */
function ndcg(ids: string[], relevant: Record<string, number>): number {
  const gain = (g: number) => 2 ** g - 1;
  const dcg = ids.slice(0, K).reduce((s, id, i) => s + gain(relevant[id] ?? 0) / Math.log2(i + 2), 0);
  const ideal = Object.values(relevant)
    .sort((a, b) => b - a)
    .slice(0, K)
    .reduce((s, g, i) => s + gain(g) / Math.log2(i + 2), 0);
  return ideal ? dcg / ideal : 0;
}

function score(ids: string[], q: Query) {
  const best = Object.entries(q.relevant).filter(([, g]) => g === 2).map(([id]) => id);
  const firstBest = ids.findIndex((id) => best.includes(id));
  return {
    ndcg: ndcg(ids, q.relevant),
    hit: ids.slice(0, K).some((id) => best.includes(id)) ? 1 : 0,
    recall: ids.slice(0, 10).filter((id) => id in q.relevant).length / Object.keys(q.relevant).length,
    mrr: firstBest === -1 ? 0 : 1 / (firstBest + 1),
  };
}

async function main() {
  const { queries } = EvalFile.parse(parse(await readFile(path.join(ROOT, "evals/retrieval-r1.yaml"), "utf8")));
  const models: EmbeddingModel[] = arg("--models")?.split(",").map((id) => embeddingModel(id)) ?? [embeddingModel()];
  if (process.argv.includes("--all-models")) models.splice(0, models.length, ...EMBEDDING_MODELS);
  const configs = arg("--configs")?.split(",") ?? Object.keys(CONFIGS);
  const kinds = [...new Set(queries.map((q) => q.kind))];

  const rows: string[] = [];
  const header = `| model | config | nDCG@${K} | hit@${K} | recall@10 | MRR | ${kinds.join(" | ")} |`;
  rows.push(header, `|${header.split("|").slice(1, -1).map(() => "---").join("|")}|`);
  for (const model of models) {
    const vectors = await embedCached(model.id, queries.map((q) => model.query(q.query)));
    for (const config of configs) {
      // Text search doesn't depend on the embedding model; run it once.
      if ((config === "text" || config === "graph-only") && model !== models[0]) continue;
      const results: (ReturnType<typeof score> & { q: Query })[] = [];
      for (const [i, q] of queries.entries()) {
        const { units } = await retrieve(q.query, {
          ...CONFIGS[config],
          model,
          queryEmbedding: vectors[i],
          limit: 10,
          perDocument: 10,
          budget: false,
        });
        results.push({ q, ...score(units.map((u) => u.id), q) });
      }
      const mean = (xs: number[]) => (xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1)).toFixed(3);
      const byKind = kinds.map((k) => mean(results.filter((r) => r.q.kind === k).map((r) => r.ndcg)));
      const row = `| ${config === "text" ? "-" : model.id} | ${config} | ${mean(results.map((r) => r.ndcg))} | ${mean(results.map((r) => r.hit))} | ${mean(results.map((r) => r.recall))} | ${mean(results.map((r) => r.mrr))} | ${byKind.join(" | ")} |`;
      rows.push(row);
      console.log(row);
    }
  }
  if (process.argv.includes("--write")) {
    // Each run is added as a section, so one file holds the model comparison and the settings comparison.
    const out = path.join(ROOT, "evals/retrieval-r1.results.md");
    const header = `# Retrieval eval, R1\n\n${queries.length} questions from evals/retrieval-r1.yaml. nDCG@${K} uses the graded relevance; hit@${K} is whether a unit graded 2 is in the top ${K}; recall@10 counts all relevant units; MRR is for the first unit graded 2. The per-kind columns are nDCG@${K}. "default" is retrieve() as the app calls it.\n`;
    const run = process.argv.slice(2).filter((a) => a !== "--write").join(" ") || "(default model, all settings)";
    const section = `\n## ${new Date().toISOString().slice(0, 10)}: ${run}\n\n${rows.join("\n")}\n`;
    const existing = existsSync(out) ? await readFile(out, "utf8") : header;
    await writeFile(out, existing + section);
    console.log(`Wrote ${path.relative(ROOT, out)}`);
  }
  await getPool().end();
}

main().catch(async (error) => {
  console.error(error);
  await getPool().end();
  process.exit(1);
});
