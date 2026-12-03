/**
 * Remove uploaded images older than a day that no message refers to, for all users.
 * Run nightly: docker exec <app> npm run images:cleanup
 */
import "../env";
import { getPool } from "../../src/lib/db";
import { CLEANUP_BATCH_SIZE, deleteAllUnusedImages } from "../../src/lib/repo/images";

async function main() {
  let removed = 0;
  // Batches keep each transaction short; the cap stops a runaway loop.
  for (let i = 0; i < 100; i++) {
    const n = await deleteAllUnusedImages();
    removed += n;
    if (n < CLEANUP_BATCH_SIZE) break;
  }
  console.log(`Removed ${removed} unused image(s).`);
  await getPool().end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
