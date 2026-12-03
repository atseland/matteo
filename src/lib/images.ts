/** Image rules shared by the upload UI (early feedback) and the API (enforcement). */

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * Photos from an iPhone (AirDrop, Photos on a Mac) are HEIC. The server never decodes them (a HEVC decoder in the app
 * process is too much memory and time for one upload); the browser turns them into JPEG when it can (Safari, in
 * prepareImage), and otherwise the student is told what to do. Browsers often give them no type, so the name says it.
 */
export const HEIC_TYPES = ["image/heic", "image/heif"] as const;
export const isHeicFile = (file: { type: string; name?: string }) =>
  (HEIC_TYPES as readonly string[]).includes(file.type) || /\.hei[cf]$/i.test(file.name ?? "");

/** What the student reads when a HEIC photo can't be sent: the phone, or a JPEG, works. */
export const HEIC_MESSAGE =
  "Bilder i HEIC-format kan ikke sendes fra denne nettleseren. Send bildet fra mobilen, eller lagre det som JPEG og prøv igjen.";

export type ImageValidationError = {
  type: "invalid_type" | "heic" | "too_large" | "upload_failed";
  message: string;
};

/** Check declared type and size. Cheap; run before uploading. */
export function validateImageFile(file: { type: string; size: number; name?: string }): ImageValidationError | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return isHeicFile(file) ? { type: "heic", message: HEIC_MESSAGE } : { type: "invalid_type", message: "Kun JPEG, PNG og WebP er støttet." };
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

/** Whether the bytes are a HEIC/HEIF photo (an ISO-BMFF file of a HEVC brand), whatever the client claims: refused with HEIC_MESSAGE. */
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(4, 8) !== "ftyp") return false;
  const major = ascii(8, 12);
  if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(major)) return true;
  // A general HEIF brand: HEIC when a compatible brand says so (AVIF is another format).
  if (major !== "mif1" && major !== "msf1") return false;
  const size = Math.min(new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0), bytes.length, 64);
  for (let i = 16; i + 4 <= size; i += 4) if (["heic", "heix", "hevc", "hevx"].includes(ascii(i, i + 4))) return true;
  return false;
}
