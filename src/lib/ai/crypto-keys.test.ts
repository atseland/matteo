import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialKeyError, decryptJson, encryptJson, keyId, usesCurrentKey } from "./crypto";

const b64 = () => randomBytes(32).toString("base64");

/** A ciphertext as the first version wrote it: "v1.<iv>.<tag>.<ciphertext>", no key id. */
function encryptV1(value: unknown, aad: string, keyBase64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyBase64, "base64"), iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf-8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

describe("credential key rotation (crypto)", () => {
  let oldKey: string;
  let newKey: string;

  beforeEach(() => {
    oldKey = b64();
    newKey = b64();
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", oldKey);
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("writes the key id into new ciphertexts", () => {
    const ciphertext = encryptJson({ a: 1 }, "aad");
    const [version, id] = ciphertext.split(".");
    expect(version).toBe("v2");
    expect(id).toBe(keyId(Buffer.from(oldKey, "base64")));
    expect(usesCurrentKey(ciphertext)).toBe(true);
  });

  it("still reads the old v1 format", () => {
    const v1 = encryptV1({ key: "sk-old" }, "aad", oldKey);
    expect(decryptJson(v1, "aad")).toEqual({ key: "sk-old" });
    expect(usesCurrentKey(v1)).toBe(false);
  });

  it("reads old ciphertexts through the previous key after the key is changed", () => {
    const v1 = encryptV1({ n: 1 }, "aad", oldKey);
    const v2 = encryptJson({ n: 2 }, "aad");
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", ` ${b64()} , ${oldKey}`);
    expect(decryptJson(v1, "aad")).toEqual({ n: 1 });
    expect(decryptJson(v2, "aad")).toEqual({ n: 2 });
    // New writes use the new key.
    const fresh = encryptJson({ n: 3 }, "aad");
    expect(fresh.split(".")[1]).toBe(keyId(Buffer.from(newKey, "base64")));
    expect(usesCurrentKey(fresh)).toBe(true);
    expect(usesCurrentKey(v2)).toBe(false);
  });

  it("gives its own error for a wrong or missing key, not a generic failure", () => {
    const v1 = encryptV1({ n: 1 }, "aad", oldKey);
    const v2 = encryptJson({ n: 2 }, "aad");
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", newKey);
    expect(() => decryptJson(v1, "aad")).toThrow(CredentialKeyError);
    expect(() => decryptJson(v1, "aad")).toThrow(/any configured key/);
    try {
      decryptJson(v2, "aad");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CredentialKeyError);
      expect((error as CredentialKeyError).reason).toBe("unknown-key");
    }
  });

  it("tells a changed or moved row from a missing key", () => {
    const v2 = encryptJson({ n: 2 }, "user-1:google");
    try {
      decryptJson(v2, "user-2:google");
      expect.unreachable();
    } catch (error) {
      expect((error as CredentialKeyError).reason).toBe("wrong-key");
    }
    expect(() => decryptJson("garbage", "aad")).toThrow(/format/);
  });
});
