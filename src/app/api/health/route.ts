import { readdirSync } from "node:fs";
import path from "node:path";
import { query } from "@/lib/db";

// Never prerendered or cached: the answer is about the database right now.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

let latestMigration: string | undefined;

/** The newest migration file shipped with this build; read from disk once. */
function newestMigrationOnDisk(): string {
  latestMigration ??= readdirSync(path.join(process.cwd(), "db", "migrations"))
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .at(-1);
  if (!latestMigration) throw new Error("no migrations on disk");
  return latestMigration;
}

/**
 * Readiness for the container healthcheck, the deploy script and outside monitoring. No login. 200 when the database
 * answers and the newest migration is applied (so a new app image never reports healthy against an old schema);
 * otherwise 503 with no details, since the caller is anonymous.
 */
export async function GET() {
  try {
    const rows = await query<{ name: string }>("SELECT name FROM schema_migrations WHERE name = $1", [
      newestMigrationOnDisk(),
    ]);
    if (rows.length === 1) return Response.json({ ok: true }, { headers: NO_STORE });
  } catch {
    // Falls through to 503; details stay out of the response.
  }
  return Response.json({ ok: false }, { status: 503, headers: NO_STORE });
}
