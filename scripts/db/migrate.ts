/**
 * Minimal SQL migration runner.
 *
 * Applies db/migrations/*.sql in filename order, each in its own transaction,
 * and records applied files in schema_migrations.
 *
 * Usage: npm run db:migrate
 */
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS_DIR } from "../env";
import { getPool } from "../../src/lib/db";

async function main() {
  const pool = getPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await pool.query<{ name: string }>(
    "SELECT name FROM schema_migrations"
  );
  const applied = new Set(rows.map((r) => r.name));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf-8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`  applied ${file}`);
      count++;
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    } finally {
      client.release();
    }
  }

  console.log(count === 0 ? "Database is up to date." : `Applied ${count} migration(s).`);
  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
