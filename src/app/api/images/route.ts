import { getUser, jsonError, rateLimited, readBodyWithLimit } from "@/lib/http";
import { detectImageType, MAX_IMAGE_BYTES } from "@/lib/images";
import { checkRateLimit } from "@/lib/rate-limit";
import { deleteUnusedImages, insertImage } from "@/lib/repo/images";

const IMAGE_RATE_LIMIT = Number(process.env.IMAGE_RATE_LIMIT ?? "20");

/** Upload an image (multipart field "file"). Returns its id for the chat request. */
export async function POST(request: Request) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const limit = await checkRateLimit(`image:${user.id}`, IMAGE_RATE_LIMIT);
  if (!limit.allowed) {
    return rateLimited(
      limit.retryAfterSeconds,
      `For mange bildeopplastinger. Prøv igjen om ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
    );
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

  const data = Buffer.from(await file.arrayBuffer());
  const mimeType = detectImageType(data);
  if (!mimeType) {
    return jsonError(415, "Filen er ikke et gyldig JPEG-, PNG- eller WebP-bilde.");
  }

  // Uploads that were never sent with a message are removed after a day.
  await deleteUnusedImages(user.id);
  const id = await insertImage(user.id, mimeType, data);
  return Response.json({ id });
}
