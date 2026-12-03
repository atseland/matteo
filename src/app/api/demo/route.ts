import { DEMO_DAILY_LIMIT, demoAnswersLeft, demoEnabled } from "@/lib/ai/demo";
import { listConnectedProviders } from "@/lib/ai/providers";
import { requireUser } from "@/lib/http";

/** The demo tutor's answers today, for a student who uses it; `null` when the student has an AI account connected. */
export type DemoResponse = { demo: { remaining: number; dailyLimit: number } | null };

export async function GET(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  // As in the chat: a student with an account of their own doesn't use the demo, even when it doesn't work.
  const onDemo = demoEnabled() && (await listConnectedProviders(user.id)).length === 0;
  const body: DemoResponse = {
    demo: onDemo ? { remaining: await demoAnswersLeft(user.id), dailyLimit: DEMO_DAILY_LIMIT } : null,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
