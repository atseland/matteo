import type { PoolClient } from "pg";
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import { getPool, query, withTransaction } from "@/lib/db";
import {
  CredentialKeyError,
  decryptJson,
  decryptJsonDetailed,
  encryptJson,
  validateKeyConfig,
  writeFormat,
} from "./crypto";

/**
 * pi CredentialStore backed by Postgres, scoped to one user.
 *
 * pi routes every write (login, OAuth token refresh) through modify(), and
 * expects it to be serialized per provider. A transaction-scoped advisory lock
 * on (user, provider) gives that guarantee across requests and server
 * instances, so two concurrent chat requests can't both refresh a token.
 */
export class PgCredentialStore implements CredentialStore {
  constructor(private readonly userId: string) {}

  private aad(providerId: string) {
    return `ai_credentials:${this.userId}:${providerId}`;
  }

  private async readWith(
    db: Pick<PoolClient, "query"> | ReturnType<typeof getPool>,
    providerId: string
  ): Promise<Credential | undefined> {
    const { rows } = await db.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM ai_credentials WHERE user_id = $1 AND provider_id = $2",
      [this.userId, providerId]
    );
    if (!rows[0]) return undefined;
    try {
      return decryptJson<Credential>(rows[0].ciphertext, this.aad(providerId));
    } catch (error) {
      // An operational fault (key rotated without the previous key, a damaged row), not "never connected": say so
      // in the log, without the ciphertext. Reading still returns nothing so the student can reconnect from
      // settings, and resolveChatModel() refuses to fall back to the demo behind their back.
      const reason = error instanceof CredentialKeyError ? error.reason : "unreadable";
      console.error(`[credentials] OPERATIONS: cannot decrypt a stored ${providerId} credential (${reason})`);
      return undefined;
    }
  }

  /** Providers this user has a stored credential for that cannot be decrypted with the configured keys. */
  async undecryptable(): Promise<string[]> {
    const rows = await query<{ provider_id: string; ciphertext: string }>(
      "SELECT provider_id, ciphertext FROM ai_credentials WHERE user_id = $1",
      [this.userId]
    );
    const broken: string[] = [];
    for (const row of rows) {
      try {
        decryptJson(row.ciphertext, this.aad(row.provider_id));
      } catch {
        broken.push(row.provider_id);
      }
    }
    return broken;
  }

  /**
   * Take the per-(user, provider) lock for the current transaction. Waits at
   * most 20 s, so a stuck token refresh can't hold up other requests forever.
   */
  private async lock(client: PoolClient, providerId: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    await client.query("SET LOCAL lock_timeout = '20s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      this.aad(providerId),
    ]);
  }

  async read(providerId: string): Promise<Credential | undefined> {
    return this.readWith(getPool(), providerId);
  }

  async list(): Promise<readonly CredentialInfo[]> {
    const rows = await query<{ provider_id: string; credential_type: Credential["type"] }>(
      "SELECT provider_id, credential_type FROM ai_credentials WHERE user_id = $1",
      [this.userId]
    );
    return rows.map((r) => ({ providerId: r.provider_id, type: r.credential_type }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    return withTransaction(async (client) => {
      await this.lock(client, providerId, options?.signal);
      const current = await this.readWith(client, providerId);
      const next = await fn(current);
      if (next === undefined) return current;

      await client.query(
        `INSERT INTO ai_credentials (user_id, provider_id, credential_type, ciphertext)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, provider_id) DO UPDATE
         SET credential_type = EXCLUDED.credential_type,
             ciphertext = EXCLUDED.ciphertext,
             updated_at = now()`,
        [this.userId, providerId, next.type, encryptJson(next, this.aad(providerId))]
      );
      return next;
    });
  }

  /** Serialized against modify(), so an in-flight token refresh can't undo a disconnect. */
  async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    await withTransaction(async (client) => {
      await this.lock(client, providerId, options?.signal);
      await client.query("DELETE FROM ai_credentials WHERE user_id = $1 AND provider_id = $2", [
        this.userId,
        providerId,
      ]);
    });
  }
}

export type RotationResult = { total: number; rotated: number; alreadyCurrent: number };

/**
 * Re-encrypts the stored AI credentials with the current key (CREDENTIALS_ENCRYPTION_KEY), in the format the app
 * writes (CREDENTIALS_FORMAT), in one transaction. The key configuration is validated first. Every row is decrypted
 * and authenticated, also those already on the current key, so "done" means every credential can be read. If one
 * can't, nothing changes and the error says which. The binding to user and provider stays the same. Safe to run
 * again. `userIds` limits it to those users (for tests); the script rotates everything.
 */
export async function rotateCredentials(options: { userIds?: string[] } = {}): Promise<RotationResult> {
  validateKeyConfig();
  const format = writeFormat();
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ user_id: string; provider_id: string; ciphertext: string }>(
      `SELECT user_id, provider_id, ciphertext FROM ai_credentials
       WHERE ($1::text[] IS NULL OR user_id = ANY($1))
       ORDER BY user_id, provider_id FOR UPDATE`,
      [options.userIds ?? null]
    );
    let rotated = 0;
    for (const row of rows) {
      const aad = `ai_credentials:${row.user_id}:${row.provider_id}`;
      let opened: ReturnType<typeof decryptJsonDetailed<Credential>>;
      try {
        opened = decryptJsonDetailed<Credential>(row.ciphertext, aad);
      } catch (error) {
        const reason = error instanceof CredentialKeyError ? error.reason : "unreadable";
        throw new Error(`Cannot read the ${row.provider_id} credential of user ${row.user_id} (${reason}); nothing was changed`);
      }
      if (opened.currentKey && opened.format === format) continue;
      await client.query("UPDATE ai_credentials SET ciphertext = $3 WHERE user_id = $1 AND provider_id = $2", [
        row.user_id,
        row.provider_id,
        encryptJson(opened.value, aad),
      ]);
      rotated++;
    }
    return { total: rows.length, rotated, alreadyCurrent: rows.length - rotated };
  });
}
