/**
 * Load the knowledge graph and the content units into Postgres, with embeddings, replacing what is there for the
 * subject. The ontology must pass `npm run ontology:check` first.
 *
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run kg:load
 *   ... npm run kg:load -- --models deepinfra/BAAI/bge-m3,openai/text-embedding-3-large   (for the eval)
 *   ... npm run kg:load -- --no-embeddings                                                (graph and text only)
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ROOT } from "../env";
import { getPool, withTransaction } from "../../src/lib/db";
import { nodeEmbeddingText, nodeRows, unitEmbeddingText, unitRows, type SolutionCheck } from "../../src/lib/kg/build";
import { validateOntology } from "../../src/lib/ontology/graph";
import { loadOntology } from "../../src/lib/ontology/load";
import { embeddingModel } from "../../src/lib/rag/models";
import { embedCached } from "./embeddings";

const SUBJECT = "r1";
const BATCH = 200;

const ChecksFile = z.object({
  units: z.array(
    z.object({
      unit: z.string(),
      verdict: z.enum(["ok", "error", "partial", "not-checkable"]),
      answer: z.string().default(""),
      note: z.string().nullish(),
    })
  ),
});

/** The CAS checks of NDLA's exam solutions (data/exams/<subject>-lk20/checks/*.yaml), by unit. */
async function loadChecks(subject: string): Promise<Map<string, SolutionCheck>> {
  const dir = path.join(ROOT, "data/exams", `${subject}-lk20`, "checks");
  const checks = new Map<string, SolutionCheck>();
  if (!existsSync(dir)) return checks;
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".yaml"))) {
    for (const c of ChecksFile.parse(parse(await readFile(path.join(dir, file), "utf8"))).units)
      checks.set(c.unit, { verdict: c.verdict, answer: c.answer, note: c.note ?? "" });
  }
  return checks;
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function main() {
  const ontology = await loadOntology(ROOT, SUBJECT);
  const { corpus } = ontology;
  if (!corpus) throw new Error("the content isn't here: fetch and convert it first (scripts/ndla)");
  const errors = [
    ...corpus.errors,
    ...validateOntology(ontology, new Set(corpus.units.keys())),
  ];
  if (errors.length) throw new Error(`fix the ontology first (npm run ontology:check):\n  ${errors.join("\n  ")}`);

  const { nodes, edges } = nodeRows(ontology.nodes);
  const checks = await loadChecks(SUBJECT);
  const { units, unitNodes, refs } = unitRows(ontology, checks);
  const searchable = units.filter((u) => u.searchable);
  console.log(`${nodes.length} nodes, ${edges.length} edges, ${units.length} units (${searchable.length} searchable)`);

  const models = process.argv.includes("--no-embeddings")
    ? []
    : (arg("--models")?.split(",") ?? [embeddingModel().id]);
  const unitVectors = new Map<string, number[][]>();
  const nodeVectors = new Map<string, number[][]>();
  for (const model of models) {
    unitVectors.set(
      model,
      await embedCached(
        model,
        searchable.map((u) => unitEmbeddingText(corpus.units.get(u.id)!, corpus.units, corpus.docs.get(u.doc_id)))
      )
    );
    nodeVectors.set(model, await embedCached(model, ontology.nodes.map(nodeEmbeddingText)));
  }

  await withTransaction(async (client) => {
    const insert = async (table: string, columns: string[], rows: object[]) => {
      for (let i = 0; i < rows.length; i += BATCH) {
        await client.query(
          `INSERT INTO ${table} (${columns.join(", ")})
           SELECT ${columns.join(", ")} FROM jsonb_populate_recordset(null::${table}, $1::jsonb)`,
          [JSON.stringify(rows.slice(i, i + BATCH))]
        );
      }
    };
    // Units and nodes cascade to their edges, annotations, references and embeddings.
    await client.query("DELETE FROM content_units WHERE subject = $1", [SUBJECT]);
    await client.query("DELETE FROM kg_nodes WHERE subject = $1", [SUBJECT]);
    await client.query("DELETE FROM kg_goals WHERE subject = $1", [SUBJECT]);

    await insert(
      "kg_goals",
      ["code", "subject", "title", "goal_set"],
      ontology.goals.map((g) => ({ code: g.code, subject: SUBJECT, title: g.title, goal_set: g.set }))
    );
    await insert(
      "kg_nodes",
      ["id", "subject", "kind", "label", "aliases", "summary", "course", "goals", "anchor", "key_distinction", "status", "names"],
      nodes.map((n) => ({ ...n, subject: SUBJECT }))
    );
    await insert("kg_edges", ["source", "relation", "target"], edges);
    await insert(
      "content_units",
      [
        "id", "subject", "doc_id", "doc_title", "doc_type", "source_url", "license", "authors", "kind", "headings",
        "role", "parent_id", "section_id", "focus", "context", "hints", "solutions", "videos", "exam", "searchable",
        "not_searchable_reason", "search_text", "solution_check",
      ],
      units.map((u) => ({ ...u, subject: SUBJECT }))
    );
    await insert("unit_nodes", ["unit_id", "node_id", "relation", "approved"], unitNodes);
    await insert("unit_refs", ["unit_id", "ref_id"], refs);

    for (const model of models) {
      const vectors = unitVectors.get(model)!;
      await insert(
        "unit_embeddings",
        ["unit_id", "model", "embedding"],
        searchable.map((u, i) => ({ unit_id: u.id, model, embedding: JSON.stringify(vectors[i]) }))
      );
      const nv = nodeVectors.get(model)!;
      await insert(
        "node_embeddings",
        ["node_id", "model", "embedding"],
        ontology.nodes.map((n, i) => ({ node_id: n.id, model, embedding: JSON.stringify(nv[i]) }))
      );
    }
  });

  const approved = new Set(unitNodes.filter((r) => r.approved).map((r) => r.unit_id)).size;
  const annotated = new Set(unitNodes.map((r) => r.unit_id)).size;
  const checked = units.filter((u) => u.solution_check).length;
  console.log(`${units.filter((u) => u.solutions.length).length} units with worked solutions, ${checked} of them checked with the CAS`);
  console.log(
    `Loaded. ${annotated} units annotated (${approved} approved), ${refs.length} references, embeddings: ${models.join(", ") || "none"}`
  );
  await getPool().end();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await getPool().end();
  process.exit(1);
});
