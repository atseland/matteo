import { describe, it, expect } from "vitest";
import { validateImageFile } from "./upload";

describe("validateImageFile", () => {
  function createMockFile(
    name: string,
    type: string,
    sizeBytes: number
  ): File {
    const buffer = new ArrayBuffer(sizeBytes);
    return new File([buffer], name, { type });
  }

  it("accepts valid JPEG", () => {
    const file = createMockFile("photo.jpg", "image/jpeg", 1024);
    expect(validateImageFile(file)).toBeNull();
  });

  it("accepts valid PNG", () => {
    const file = createMockFile("photo.png", "image/png", 1024);
    expect(validateImageFile(file)).toBeNull();
  });

  it("rejects unsupported types", () => {
    const file = createMockFile("doc.pdf", "application/pdf", 1024);
    const error = validateImageFile(file);
    expect(error).not.toBeNull();
    expect(error?.type).toBe("invalid_type");
  });

  it("rejects files over 10MB", () => {
    const file = createMockFile("big.jpg", "image/jpeg", 11 * 1024 * 1024);
    const error = validateImageFile(file);
    expect(error).not.toBeNull();
    expect(error?.type).toBe("too_large");
  });

  it("accepts files exactly at 10MB", () => {
    const file = createMockFile("exact.jpg", "image/jpeg", 10 * 1024 * 1024);
    expect(validateImageFile(file)).toBeNull();
  });

  it("rejects GIF files", () => {
    const file = createMockFile("anim.gif", "image/gif", 1024);
    const error = validateImageFile(file);
    expect(error).not.toBeNull();
    expect(error?.type).toBe("invalid_type");
  });
});
