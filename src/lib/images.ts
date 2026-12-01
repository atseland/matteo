/** Image rules shared by the upload UI (early feedback) and the API (enforcement). */

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export type ImageValidationError = {
  type: "invalid_type" | "too_large" | "upload_failed";
  message: string;
};

/** Check declared type and size. Cheap; run before uploading. */
export function validateImageFile(file: { type: string; size: number }): ImageValidationError | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return { type: "invalid_type", message: "Kun JPEG, PNG og WebP er støttet." };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { type: "too_large", message: "Bildet er for stort. Maks 10 MB." };
  }
  return null;
}

/** Detect the real image type from magic bytes, ignoring what the client claims. */
export function detectImageType(bytes: Uint8Array): AllowedImageType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}
