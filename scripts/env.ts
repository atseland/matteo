/**
 * Shared setup for CLI scripts: loads .env.local (Next.js convention) and
 * exposes common paths. Import this before anything that reads process.env.
 */
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

dotenv.config({ path: path.join(ROOT, ".env.local"), quiet: true });

export const MIGRATIONS_DIR = path.join(ROOT, "db/migrations");
