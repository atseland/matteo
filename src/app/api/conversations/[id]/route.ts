import { z } from "zod";
import { requireUser, isUuid, jsonError, readJsonWithLimit } from "@/lib/http";
import { deleteConversation, MAX_TITLE_LENGTH, renameConversation } from "@/lib/repo/conversations";
import { sanitizeText } from "@/lib/validation";

const renameSchema = z.object({
  title: z
    .string()
    .transform((t) => sanitizeText(t).replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Navnet kan ikke være tomt.").max(MAX_TITLE_LENGTH, `Navnet kan ha maks ${MAX_TITLE_LENGTH} tegn.`)),
});

/** Rename a conversation. */
export async function PATCH(request: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(404, "Conversation not found");

  const body = await readJsonWithLimit(request, 4096);
  if (body === "too_large") return jsonError(413, "For stor forespørsel.");
  const parsed = renameSchema.safeParse(body);
  if (!parsed.success) {
    // Only the length messages are ours (and Norwegian); a malformed body gets a generic one.
    const issue = parsed.error.issues[0];
    const lengthIssue = issue?.code === "too_small" || issue?.code === "too_big";
    return jsonError(400, lengthIssue ? issue.message : "Ugyldig navn.");
  }

  if (!(await renameConversation(user.id, id, parsed.data.title))) {
    return jsonError(404, "Conversation not found");
  }
  return Response.json({ ok: true, title: parsed.data.title });
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { id } = await ctx.params;
  const result = isUuid(id) ? await deleteConversation(user.id, id) : "not_found";
  if (result === "not_found") return jsonError(404, "Conversation not found");
  if (result === "busy") {
    return jsonError(409, "Svaret skrives fortsatt. Stopp det, eller vent til det er ferdig, før du sletter samtalen.");
  }
  return Response.json({ ok: true });
}
