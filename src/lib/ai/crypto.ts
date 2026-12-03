import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM encryption for credentials at rest. The associated data binds a
 * ciphertext to its row (user + provider), so a ciphertext copied into another
 * user's row fails to decrypt.
 *
 * Formats, each part base64url:
 * - "v1.<iv>.<tag>.<ciphertext>": no key id, so reading tries the current key and then the previous ones in order.
 *   Written by default, so a rollback to the previous app version can still read everything.
 * - "v2.<key id>.<iv>.<tag>.<ciphertext>": the key id is the first 8 bytes of the key's SHA-256 (no configuration, and
 *   it says nothing useful about the key). Always readable; written only with CREDENTIALS_FORMAT=v2, once no running
 *   version is older than the one that reads it.
 *
 * Rotating the key: put the new key in CREDENTIALS_ENCRYPTION_KEY and the old one in
 * CREDENTIALS_ENCRYPTION_KEY_PREVIOUS (comma separated, if there are several), run
 * `npx tsx scripts/rotate-credentials-key.ts`, and remove the old key once it reports nothing left to rotate.
 */

/** Why a ciphertext couldn't be read. These are operational faults, not "the student never connected". */
export class CredentialKeyError extends Error {
  constructor(
    readonly reason: "no-key" | "unknown-key" | "wrong-key" | "format",
    message: string
  ) {
    super(message);
    this.name = "CredentialKeyError";
  }
}

function parseKey(raw: string, name: string): Buffer {
  const key = Buffer.from(raw.trim(), "base64");
  if (key.length !== 32) throw new CredentialKeyError("no-key", `${name} must be 32 bytes, base64-encoded`);
  return key;
}

export function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest().subarray(0, 8).toString("base64url");
}

function currentKey(): Buffer {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!raw) {
    throw new CredentialKeyError(
      "no-key",
      "CREDENTIALS_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32"
    );
  }
  return parseKey(raw, "CREDENTIALS_ENCRYPTION_KEY");
}

/** The current key first, then the previous ones (CREDENTIALS_ENCRYPTION_KEY_PREVIOUS), for reading during a rotation. */
function readKeys(): Buffer[] {
  const previous = (process.env.CREDENTIALS_ENCRYPTION_KEY_PREVIOUS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => parseKey(k, "CREDENTIALS_ENCRYPTION_KEY_PREVIOUS"));
  return [currentKey(), ...previous];
}

/**
 * The format new ciphertexts are written in: "v1" unless CREDENTIALS_FORMAT=v2. The previous app version only reads
 * v1, so v2 is switched on once every running instance can read it; until then a rollback still reads everything.
 */
export type CredentialFormat = "v1" | "v2";

export function writeFormat(): CredentialFormat {
  const raw = process.env.CREDENTIALS_FORMAT?.trim() || "v1";
  if (raw !== "v1" && raw !== "v2") throw new CredentialKeyError("format", `CREDENTIALS_FORMAT must be v1 or v2, got "${raw}"`);
  return raw;
}

/** Checks the key configuration (current and previous keys, and the format) and throws if it is wrong. */
export function validateKeyConfig(): void {
  readKeys();
  writeFormat();
}

export function encryptJson(value: unknown, associatedData: string): string {
  const key = currentKey();
  const format = writeFormat();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(associatedData, "utf-8"));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf-8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const parts = [iv, tag, ciphertext].map((p) => p.toString("base64url"));
  return (format === "v2" ? ["v2", keyId(key), ...parts] : ["v1", ...parts]).join(".");
}

function open(key: Buffer, iv: string, tag: string, ciphertext: string, associatedData: string): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(associatedData, "utf-8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
}

export function decryptJson<T>(payload: string, associatedData: string): T {
  return decryptJsonDetailed<T>(payload, associatedData).value;
}

/** Decrypts, and says which format it was and whether the current key (not a previous one) opened it. */
export function decryptJsonDetailed<T>(
  payload: string,
  associatedData: string
): { value: T; format: CredentialFormat; currentKey: boolean } {
  const parts = payload.split(".");
  const keys = readKeys();
  let plaintext: Buffer | undefined;
  let format: CredentialFormat = "v1";
  let usedCurrent = false;

  if (parts[0] === "v2" && parts.length === 5 && parts.slice(1).every(Boolean)) {
    const [, id, iv, tag, ciphertext] = parts;
    const key = keys.find((k) => keyId(k) === id);
    if (!key) {
      throw new CredentialKeyError("unknown-key", `Ciphertext was written with key ${id}, which is not configured`);
    }
    try {
      plaintext = open(key, iv, tag, ciphertext, associatedData);
      format = "v2";
      usedCurrent = key === keys[0];
    } catch {
      // The right key but a failed check: the row or its binding (user, provider) has been changed.
      throw new CredentialKeyError("wrong-key", "Ciphertext failed authentication (changed, or bound to another row)");
    }
  } else if (parts[0] === "v1" && parts.length === 4 && parts.slice(1).every(Boolean)) {
    const [, iv, tag, ciphertext] = parts;
    for (const key of keys) {
      try {
        plaintext = open(key, iv, tag, ciphertext, associatedData);
        usedCurrent = key === keys[0];
        break;
      } catch {
        // Try the next key.
      }
    }
    if (!plaintext) {
      throw new CredentialKeyError("wrong-key", "v1 ciphertext could not be read with any configured key");
    }
  } else {
    throw new CredentialKeyError("format", "Unsupported credential ciphertext format");
  }
  return { value: JSON.parse(plaintext.toString("utf-8")) as T, format, currentKey: usedCurrent };
}
