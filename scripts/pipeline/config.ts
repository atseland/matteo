/**
 * Pipeline configuration — shared constants, env loading, and Supabase admin client.
 */
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

// Load .env.local (Next.js convention)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(ROOT, ".env.local") });

// Validate required environment variables
const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "AI_GATEWAY_API_KEY",
] as const;

for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
export const AI_GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY!;
export const AI_GATEWAY_BASE_URL = "https://ai-gateway.vercel.sh/v1";

// Supabase admin client (bypasses RLS)
export const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// Data directory paths
export const RAW_DIR = path.join(ROOT, "data/raw/R1");
export const PROCESSED_DIR = path.join(ROOT, "data/processed/R1");
export const CURRICULUM_RAW_DIR = path.join(RAW_DIR, "curriculum");
export const CURRICULUM_PROCESSED_DIR = path.join(PROCESSED_DIR, "curriculum");
export const EXAMS_RAW_DIR = path.join(RAW_DIR, "exams");
export const EXAMS_PROCESSED_DIR = path.join(PROCESSED_DIR, "exams");

// AI models
export const CHUNKING_MODEL = "anthropic/claude-sonnet-4-5-20250929";
export const EMBEDDING_MODEL = "openai/text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;

// Batch sizes
export const EMBEDDING_BATCH_SIZE = 50;
export const DB_INSERT_BATCH_SIZE = 50;

// Rate limiting
export const RATE_LIMIT_DELAY_MS = 2000;
