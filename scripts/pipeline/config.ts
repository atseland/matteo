/**
 * Pipeline configuration: paths, batch sizes and the model used to structure content.
 */
import path from "node:path";
import { ROOT } from "../env";

// Data directory paths (data/ is git-ignored; see README "Content")
export const RAW_DIR = path.join(ROOT, "data/raw/R1");
export const PROCESSED_DIR = path.join(ROOT, "data/processed/R1");
export const CURRICULUM_RAW_DIR = path.join(RAW_DIR, "curriculum");
export const CURRICULUM_PROCESSED_DIR = path.join(PROCESSED_DIR, "curriculum");
export const EXAMS_RAW_DIR = path.join(RAW_DIR, "exams");
export const EXAMS_PROCESSED_DIR = path.join(PROCESSED_DIR, "exams");

/**
 * Model that turns chapters and exams into chunks, as "provider/model-id".
 * Runs through pi with your own credentials: `npm run pipeline:login`, or an
 * API key in the environment (OPENAI_API_KEY, GEMINI_API_KEY, ...).
 */
export const CHUNKING_MODEL = process.env.PIPELINE_MODEL ?? "openai/gpt-5.5";

// Batch sizes
export const EMBEDDING_BATCH_SIZE = 32;
export const DB_INSERT_BATCH_SIZE = 50;

// Pause between LLM calls, and base delay for retries
export const RATE_LIMIT_DELAY_MS = 2000;

/** PDF pages are rendered to PNG at this scale before being sent to the model. */
export const PDF_RENDER_SCALE = 2;
