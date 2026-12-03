/**
 * Delete guest accounts older than GUEST_MAX_AGE_DAYS (default 7) with all their data. Creating a guest removes a few
 * expired ones by itself; this removes them all, also when no new guests arrive.
 * Run nightly: docker exec <app> npm run guests:cleanup
 */
import "../env";
import { getPool } from "../../src/lib/db";
import { envInt } from "../../src/lib/env";
import { deleteExpiredGuests } from "../../src/lib/repo/guests";

const BATCH = 100;

async function main() {
  const maxAgeDays = envInt("GUEST_MAX_AGE_DAYS", 7, { min: 1 });
  let removed = 0;
  // Batches keep each transaction short; the cap stops a runaway loop.
  for (let i = 0; i < 100; i++) {
    const n = await deleteExpiredGuests({ maxAgeDays, limit: BATCH });
    removed += n;
    if (n < BATCH) break;
  }
  console.log(`Removed ${removed} guest account(s) older than ${maxAgeDays} day(s).`);
  await getPool().end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
