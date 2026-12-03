import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { decryptJson, encryptJson } from "./crypto";

describe("credential encryption", () => {
  beforeAll(() => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });

  it("round-trips JSON", () => {
    const value = { type: "oauth", access: "a", refresh: "r", expires: 123 };
    const ciphertext = encryptJson(value, "user-1:openai");
    expect(ciphertext).not.toContain("refresh");
    expect(decryptJson(ciphertext, "user-1:openai")).toEqual(value);
  });

  it("uses a fresh IV for every encryption", () => {
    expect(encryptJson({ a: 1 }, "x")).not.toBe(encryptJson({ a: 1 }, "x"));
  });

  it("rejects a ciphertext moved to another user's row", () => {
    const ciphertext = encryptJson({ key: "secret" }, "user-1:openai");
    expect(() => decryptJson(ciphertext, "user-2:openai")).toThrow();
  });

  it("rejects tampered ciphertext", () => {
    const [version, id, iv, tag, data] = encryptJson({ key: "secret" }, "aad").split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 1;
    expect(() =>
      decryptJson([version, id, iv, tag, flipped.toString("base64url")].join("."), "aad")
    ).toThrow();
  });

  it("requires a 32-byte key", () => {
    const original = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = randomBytes(16).toString("base64");
    expect(() => encryptJson({}, "aad")).toThrow(/32 bytes/);
    process.env.CREDENTIALS_ENCRYPTION_KEY = original;
  });
});
