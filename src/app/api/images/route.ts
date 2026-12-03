import { freeDiskMb } from "@/lib/disk";
import { envInt } from "@/lib/env";
import { guestImageQuotas } from "@/lib/guest/config";
import { requireUser, jsonError, rateLimited, readBodyWithLimit } from "@/lib/http";
import { detectImageType, MAX_IMAGE_BYTES } from "@/lib/images";
import { ImageProcessingError, processImage } from "@/lib/image-processing";
import { checkRateLimit } from "@/lib/rate-limit";
import { UploadGate } from "@/lib/upload-gate";
import { deleteAllUnusedImages, deleteUnusedImages, insertImage } from "@/lib/repo/images";

const IMAGE_RATE_LIMIT = envInt("IMAGE_RATE_LIMIT", 20, { min: 1 });
const MB = 1024 * 1024;

/** The global cleanup runs at most this often per server process. */
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let lastCleanup = 0;

// Bounds memory on a small server: bodies and decoded pixels exist for only a few uploads at a time.
const gate = new UploadGate(envInt("IMAGE_MAX_CONCURRENT_UPLOADS", 2, { min: 1 }), 4);

/** Upload an image (multipart field "file"). Returns its id for the chat request. */
export async function POST(request: Request) {
  const release = await gate.acquire();
  if (!release) {
    return Response.json(
      { error: "Mange laster opp bilder akkurat nå. Prøv igjen om noen sekunder." },
      { status: 503, headers: { "Retry-After": "5" } }
    );
  }
  try {
    return await handleUpload(request);
  } finally {
    release();
  }
}

async function handleUpload(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const limit = await checkRateLimit(`image:${user.id}`, IMAGE_RATE_LIMIT);
  if (!limit.allowed) {
    return rateLimited(
      limit.retryAfterSeconds,
      `For mange bildeopplastinger. Prøv igjen om ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
    );
  }

  // Keep a disk reserve for the database, backups and logs. Chat keeps working without new uploads.
  const minFreeMb = envInt("IMAGE_MIN_FREE_DISK_MB", 5120);
  const freeMb = await freeDiskMb();
  if (freeMb !== null && freeMb < minFreeMb) {
    return jsonError(503, "Bildeopplasting er midlertidig stengt. Du kan fortsatt skrive til Matteo.");
  }

  // Allow some room for multipart framing around the file itself.
  const body = await readBodyWithLimit(request, MAX_IMAGE_BYTES + 64 * 1024);
  if (body === "too_large") return jsonError(413, "Bildet er for stort. Maks 10 MB.");
  const form = await new Response(body, {
    headers: { "Content-Type": request.headers.get("content-type") ?? "" },
  })
    .formData()
    .catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return jsonError(400, "Mangler bildefil.");
  if (file.size > MAX_IMAGE_BYTES) return jsonError(413, "Bildet er for stort. Maks 10 MB.");

  const original = Buffer.from(await file.arrayBuffer());
  if (!detectImageType(original)) {
    return jsonError(415, "Filen er ikke et gyldig JPEG-, PNG- eller WebP-bilde.");
  }
  let processed;
  try {
    processed = await processImage(original);
  } catch (error) {
    if (!(error instanceof ImageProcessingError)) throw error;
    return jsonError(415, "Bildet kunne ikke leses, eller det har for mange piksler. Prøv et annet bilde.");
  }

  // Uploads that were never sent with a message are removed after a day: the user's own now, everyone's at most hourly.
  await deleteUnusedImages(user.id);
  if (Date.now() - lastCleanup > CLEANUP_INTERVAL_MS) {
    lastCleanup = Date.now();
    await deleteAllUnusedImages().catch((error) => console.error("Image cleanup failed", error));
  }

  // Default 4000 MB: nightly full dumps are kept for 14 days on the same disk, so images (which are in every dump)
  // must stay small enough for the dumps and the disk reserve to fit beside them.
  const result = await insertImage(user.id, processed.mimeType, processed.data, {
    userBytes: envInt("IMAGE_USER_QUOTA_MB", 200, { min: 1 }) * MB,
    totalBytes: envInt("IMAGE_TOTAL_QUOTA_MB", 4000, { min: 1 }) * MB,
    // Guests have their own, smaller room.
    ...(user.isAnonymous ? guestImageQuotas() : {}),
  });
  if (!result.ok) {
    return result.reason === "user_quota"
      ? jsonError(413, "Du har brukt opp plassen til bilder. Bilder du ikke sender, fjernes etter ett døgn.")
      : jsonError(503, "Bildeopplasting er midlertidig stengt fordi lageret er fullt. Du kan fortsatt skrive til Matteo.");
  }
  return Response.json({ id: result.id });
}
