import { z } from "zod";
import { requireUser, jsonError, readJsonWithLimit } from "@/lib/http";
import { getTutorName, setTutorName } from "@/lib/repo/settings";
import { TUTOR_NAMES } from "@/lib/tutor-name";

export type SettingsResponse = { tutorName: (typeof TUTOR_NAMES)[number] };

/** The signed-in student's own settings. */
export async function GET(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  return Response.json({ tutorName: await getTutorName(user.id) } satisfies SettingsResponse);
}

const settingsSchema = z.object({ tutorName: z.enum(TUTOR_NAMES) });

export async function PUT(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  const body = await readJsonWithLimit(request, 1024);
  if (body === "too_large") return jsonError(413, "Forespørselen er for stor.");
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Ugyldig navn.");
  await setTutorName(user.id, parsed.data.tutorName);
  return Response.json({ tutorName: parsed.data.tutorName } satisfies SettingsResponse);
}
