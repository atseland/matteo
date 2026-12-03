import { getUser, isUuid, jsonError } from "@/lib/http";
import { getImage } from "@/lib/repo/images";

export async function GET(request: Request, ctx: RouteContext<"/api/images/[id]">) {
  const user = await getUser(request.headers);
  if (!user) return jsonError(401, "Unauthorized");

  const { id } = await ctx.params;
  const image = isUuid(id) ? await getImage(user.id, id) : null;
  if (!image) return jsonError(404, "Image not found");

  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": image.mime_type,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
