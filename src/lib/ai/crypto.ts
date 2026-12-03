import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM encryption for credentials at rest. The associated data binds a
 * ciphertext to its row (user + provider), so a ciphertext copied into another
 * user's row fails to decrypt.
 *
 * Format: "v2.<key id>.<iv>.<tag>.<ciphertext>", each part base64url. The key id is the first 8 bytes of the key's
 * SHA-256, so it needs no configuration and says nothing useful about the key. The old "v1.<iv>.<tag>.<ciphertext>"
 * (no key id) is still read, by trying the keys in turn.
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

/** True when the ciphertext is written with the current key, i.e. nothing is left to rotate. */
export function usesCurrentKey(payload: string): boolean {
  const [version, id] = payload.split(".");
  return version === "v2" && id === keyId(currentKey());
}

export function encryptJson(value: unknown, associatedData: string): string {
  const key = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(associatedData, "utf-8"));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf-8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return ["v2", keyId(key), iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

function open(key: Buffer, iv: string, tag: string, ciphertext: string, associatedData: string): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(associatedData, "utf-8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
}

export function decryptJson<T>(payload: string, associatedData: string): T {
  const parts = payload.split(".");
  const keys = readKeys();
  let plaintext: Buffer | undefined;

  if (parts[0] === "v2" && parts.length === 5 && parts.slice(1).every(Boolean)) {
    const [, id, iv, tag, ciphertext] = parts;
    const key = keys.find((k) => keyId(k) === id);
    if (!key) {
      throw new CredentialKeyError("unknown-key", `Ciphertext was written with key ${id}, which is not configured`);
    }
    try {
      plaintext = open(key, iv, tag, ciphertext, associatedData);
    } catch {
      // The right key but a failed check: the row or its binding (user, provider) has been changed.
      throw new CredentialKeyError("wrong-key", "Ciphertext failed authentication (changed, or bound to another row)");
    }
  } else if (parts[0] === "v1" && parts.length === 4 && parts.slice(1).every(Boolean)) {
    const [, iv, tag, ciphertext] = parts;
    for (const key of keys) {
      try {
        plaintext = open(key, iv, tag, ciphertext, associatedData);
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
  return JSON.parse(plaintext.toString("utf-8")) as T;
}
