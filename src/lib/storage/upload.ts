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

/** Validate file client-side before upload. */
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
