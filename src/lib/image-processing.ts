import decodeHeic from "heic-decode";
import sharp from "sharp";
import { detectImageType, isHeic } from "@/lib/images";

/** Decoded size cap. A 50 MP phone photo passes; a small file that claims to be gigapixels does not. */
export const MAX_INPUT_PIXELS = 64_000_000;
/** Longest side after re-encoding. Plenty for handwriting, and keeps files and model input small. */
export const MAX_OUTPUT_SIDE = 2560;
/** PNGs (screenshots, scans) stay PNG unless that gets bigger than this; then they become JPEG. */
const MAX_PNG_BYTES = 3 * 1024 * 1024;

// A small server (2 vCPU): one libvips thread per image and no operation cache keep memory predictable.
sharp.cache(false);
sharp.concurrency(1);

export class ImageProcessingError extends Error {}

export type ProcessedImage = { data: Buffer; mimeType: "image/jpeg" | "image/png" };

/**
 * Decode an upload with a pixel cap and re-encode it: orientation applied, scaled down, and all metadata
 * (EXIF, GPS, XMP, ICC) dropped. The bytes that are stored and sent to the model are always our own encoding,
 * never the uploaded file.
 */
export async function processImage(
  input: Buffer,
  { maxInputPixels = MAX_INPUT_PIXELS }: { maxInputPixels?: number } = {}
): Promise<ProcessedImage> {
  // First line: only the formats we accept, judged by content.
  const heic = isHeic(input);
  const type = heic ? "image/heic" : detectImageType(input);
  if (!type) throw new ImageProcessingError("unsupported type");
  // HEIC is decoded here (libheif in WebAssembly; sharp's own libheif reads only AVIF), within the same pixel cap.
  const raw = heic ? await decodeHeicCapped(input, maxInputPixels) : null;

  const pipeline = () =>
    (raw
      ? sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 }, limitInputPixels: maxInputPixels })
      : sharp(input, { limitInputPixels: maxInputPixels, failOn: "warning" }))
      .rotate()
      .resize({ width: MAX_OUTPUT_SIDE, height: MAX_OUTPUT_SIDE, fit: "inside", withoutEnlargement: true });

  try {
    if (type === "image/png") {
      const png = await pipeline().png({ compressionLevel: 9 }).toBuffer();
      if (png.byteLength <= MAX_PNG_BYTES) return { data: png, mimeType: "image/png" };
    }
    // Transparent areas become white, like paper.
    const jpeg = await pipeline().flatten({ background: "#ffffff" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    return { data: jpeg, mimeType: "image/jpeg" };
  } catch (error) {
    throw new ImageProcessingError(error instanceof Error ? error.message : "decode failed");
  }
}

/** The first image of a HEIC file as RGBA pixels, refused before decoding when it has more pixels than the cap. */
async function decodeHeicCapped(input: Buffer, maxPixels: number): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  let images: Awaited<ReturnType<typeof decodeHeic.all>> | undefined;
  try {
    images = await decodeHeic.all({ buffer: new Uint8Array(input) });
    const first = images[0];
    if (!first || first.width * first.height > maxPixels) throw new ImageProcessingError("too many pixels");
    return await first.decode();
  } catch (error) {
    throw error instanceof ImageProcessingError ? error : new ImageProcessingError(error instanceof Error ? error.message : "decode failed");
  } finally {
    images?.dispose();
  }
}
