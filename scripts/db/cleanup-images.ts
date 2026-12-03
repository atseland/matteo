/**
 * Remove uploaded images older than a day that no message refers to, for all users.
 * Run nightly: docker exec <app> npm run images:cleanup
 */
import "../env";
import { getPool } from "../../src/lib/db";
import { deleteAllUnusedImages } from "../../src/lib/repo/images";

async function main() {
  const removed = await deleteAllUnusedImages();
  console.log(`Removed ${removed} unused image(s).`);
  await getPool().end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
