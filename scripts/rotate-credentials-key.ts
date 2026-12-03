/**
 * Re-encrypts every stored AI credential with the current CREDENTIALS_ENCRYPTION_KEY, in one transaction.
 *
 *   CREDENTIALS_ENCRYPTION_KEY=<new> CREDENTIALS_ENCRYPTION_KEY_PREVIOUS=<old> npx tsx scripts/rotate-credentials-key.ts
 *
 * Reads rows with the new key or any previous one, writes them with the new key, keeping the binding to user and
 * provider. If one row can't be read, nothing is changed. Prints counts only, never a credential. Safe to run again.
 */
import "./env";
import { rotateCredentials } from "@/lib/ai/credential-store";
import { getPool } from "@/lib/db";

try {
  const { total, rotated, alreadyCurrent } = await rotateCredentials();
  console.log(`Credentials: ${total} in total, ${rotated} re-encrypted with the current key, ${alreadyCurrent} already on it.`);
  if (rotated === 0) console.log("Nothing left to rotate: CREDENTIALS_ENCRYPTION_KEY_PREVIOUS can be removed.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await getPool().end();
}
