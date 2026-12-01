import type { PoolClient } from "pg";
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import { getPool, query, withTransaction } from "@/lib/db";
import { decryptJson, encryptJson } from "./crypto";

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
      // E.g. after rotating CREDENTIALS_ENCRYPTION_KEY. Treat it as missing so
      // the user can reconnect instead of being locked out of settings.
      console.error(`[credentials] could not decrypt ${providerId} for ${this.userId}:`, error);
      return undefined;
    }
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
