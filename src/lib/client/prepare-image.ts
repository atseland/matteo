/**
 * A photo made ready in the browser before it is uploaded: the longest side at most 1600 px, as a JPEG of quality 0.85,
 * turned upright. Handwriting reads well at that size, and the upload is quick on a phone. A HEIC photo the browser can
 * read (Safari) becomes a JPEG here too; one it can't read is sent as it is, and the server converts it.
 */
import { isHeicFile } from "@/lib/images";

export const PREPARED_MAX_SIDE = 1600;
export const PREPARED_QUALITY = 0.85;

/** The size to draw a picture at: within `max` on the longest side, never larger than it is. */
export function fitWithin(width: number, height: number, max = PREPARED_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, "") || "bilde"}.jpg`;

export async function prepareImage(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Not readable here (HEIC in Chrome): the server reads it, or says it can't.
    return isHeicFile(file) && !file.type ? new File([file], file.name, { type: "image/heic" }) : file;
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // Transparent areas become white, like paper.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", PREPARED_QUALITY));
    // A small picture can come out larger as a JPEG; it is kept as it was then (unless the server can't read it).
    if (!blob || (blob.size >= file.size && !isHeicFile(file))) return file;
    return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}
