import { describe, expect, it } from "vitest";
import { detectImageType, MAX_IMAGE_BYTES, validateImageFile } from "./images";

const bytes = (...values: number[]) => new Uint8Array([...values, ...new Array(16).fill(0)]);

describe("detectImageType", () => {
  it("detects JPEG, PNG and WebP from magic bytes", () => {
    expect(detectImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(detectImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(
      detectImageType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))
    ).toBe("image/webp");
  });

  it("rejects other content regardless of the claimed type", () => {
    expect(detectImageType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(detectImageType(bytes(0x25, 0x50, 0x44, 0x46))).toBeNull(); // %PDF
    expect(detectImageType(new Uint8Array())).toBeNull();
  });
});

describe("validateImageFile", () => {
  it("accepts supported types within the size limit", () => {
    expect(validateImageFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(validateImageFile({ type: "image/webp", size: MAX_IMAGE_BYTES })).toBeNull();
  });

  it("rejects unsupported types", () => {
    expect(validateImageFile({ type: "image/gif", size: 10 })?.type).toBe("invalid_type");
    expect(validateImageFile({ type: "application/pdf", size: 10 })?.type).toBe("invalid_type");
  });

  it("tells the student a HEIC photo the browser couldn't turn into JPEG can't be sent, and what to do", () => {
    const heic = validateImageFile({ type: "image/heic", size: 10, name: "IMG_0001.HEIC" });
    expect(heic?.type).toBe("heic");
    expect(heic?.message).toMatch(/HEIC/);
    expect(validateImageFile({ type: "", size: 10, name: "IMG_0001.heic" })?.type).toBe("heic");
  });

  it("rejects files over 10 MB", () => {
    expect(validateImageFile({ type: "image/jpeg", size: MAX_IMAGE_BYTES + 1 })?.type).toBe("too_large");
  });
});
