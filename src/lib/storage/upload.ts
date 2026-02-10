import { createClient } from "@/lib/supabase/client";

const ALLOWED_TYPES = ["image/jpeg", "image/png"];
const MAX_SIZE = 10 * 1024 * 1024; // 10MB

export type UploadError = {
  type: "invalid_type" | "too_large" | "upload_failed";
  message: string;
};

export type UploadResult =
  | { ok: true; path: string; url: string }
  | { ok: false; error: UploadError };

/** Validate file client-side before upload (type + size). */
export function validateImageFile(file: File): UploadError | null {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return {
      type: "invalid_type",
      message: "Kun JPEG og PNG er støttet.",
    };
  }
  if (file.size > MAX_SIZE) {
    return {
      type: "too_large",
      message: "Bildet er for stort. Maks 10MB.",
    };
  }
  return null;
}

/** Verify file content by reading magic bytes (not just extension). */
async function verifyMagicBytes(file: File): Promise<boolean> {
  const buffer = await file.slice(0, 8).arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return true;
  }
  return false;
}

/**
 * Upload an image to Supabase Storage under the user's folder.
 * Returns the storage path and a signed URL.
 */
export async function uploadImage(
  file: File,
  userId: string
): Promise<UploadResult> {
  const validationError = validateImageFile(file);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  // Verify actual file content matches claimed type
  const validContent = await verifyMagicBytes(file);
  if (!validContent) {
    return {
      ok: false,
      error: {
        type: "invalid_type",
        message: "Filinnholdet samsvarer ikke med filtypen.",
      },
    };
  }

  const supabase = createClient();
  const ext = file.name.split(".").pop() ?? "jpg";
  const fileName = `${Date.now()}.${ext}`;
  const path = `${userId}/${fileName}`;

  const { error } = await supabase.storage
    .from("chat-images")
    .upload(path, file, {
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    return {
      ok: false,
      error: { type: "upload_failed", message: error.message },
    };
  }

  // Get signed URL (valid for 1 hour)
  const { data: signedData } = await supabase.storage
    .from("chat-images")
    .createSignedUrl(path, 3600);

  const url = signedData?.signedUrl ?? "";

  return { ok: true, path, url };
}
