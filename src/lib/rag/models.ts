/**
 * The supporting models retrieval uses, all through Opper (src/lib/opper.ts). Chosen with the retrieval eval
 * (`npm run kg:eval`, evals/retrieval-r1.yaml); see the numbers there before changing a default.
 */

export type EmbeddingModel = {
  id: string;
  /** How a student's question is written before embedding. Instruction-tuned models want the task stated. */
  query: (text: string) => string;
};

const TASK = "Given a question from a student in upper secondary mathematics, retrieve course material or exercises that help";
const instructed = (text: string) => `Instruct: ${TASK}\nQuery: ${text}`;
const plain = (text: string) => text;

/** Candidates the eval compares. Documents are embedded as they are; only the query side differs. */
export const EMBEDDING_MODELS: EmbeddingModel[] = [
  { id: "deepinfra/Qwen/Qwen3-Embedding-8B", query: instructed },
  { id: "deepinfra/Qwen/Qwen3-Embedding-4B", query: instructed },
  { id: "deepinfra/BAAI/bge-m3", query: plain },
  { id: "openai/text-embedding-3-large", query: plain },
  { id: "vertexai/gemini-embedding-2", query: plain },
];

export const DEFAULT_EMBEDDING_MODEL = "deepinfra/Qwen/Qwen3-Embedding-8B";

export function embeddingModel(id = process.env.EMBEDDING_MODEL ?? DEFAULT_EMBEDDING_MODEL): EmbeddingModel {
  return EMBEDDING_MODELS.find((m) => m.id === id) ?? { id, query: plain };
}

/** Cohere Rerank 3.5 on AWS, priced per search. */
export const RERANK_MODEL = process.env.RERANK_MODEL ?? "aws/cohere/rerank-v3.5";

/** Reads a unit and the concept list and picks what the unit is about. Offline only (scripts/kg/annotate.ts). */
export const ANNOTATION_MODEL = "anthropic/claude-haiku-5-5";
