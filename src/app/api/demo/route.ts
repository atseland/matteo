import { DEMO_DAILY_LIMIT, demoAnswersLeft, demoEnabled, demoUsedUpForEveryone } from "@/lib/ai/demo";
import { listConnectedProviders } from "@/lib/ai/providers";
import { guestAnswerLimit } from "@/lib/guest/config";
import { requireUser } from "@/lib/http";

/**
 * The demo tutor's answers today, for a student who uses it; `null` when the student has an AI account connected.
 * `usedUp`: the cap all students share is reached, so the student gets no more today whatever `remaining` says.
 */
export type DemoResponse = { demo: { remaining: number; dailyLimit: number; usedUp: boolean } | null };

export async function GET(request: Request) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;
  // As in the chat: a student with an account of their own doesn't use the demo, even when it doesn't work.
  const onDemo = demoEnabled() && (await listConnectedProviders(user.id)).length === 0;
  let demo: DemoResponse["demo"] = null;
  if (onDemo) {
    // A guest has their own, lower limit and shares one with the other guests (src/lib/ai/demo.ts).
    const guest = Boolean(user.isAnonymous);
    const dailyLimit = guest ? guestAnswerLimit() : DEMO_DAILY_LIMIT;
    const [remaining, usedUp] = await Promise.all([demoAnswersLeft(user.id, dailyLimit), demoUsedUpForEveryone({ guest })]);
    demo = { remaining, dailyLimit, usedUp };
  }
  const body: DemoResponse = { demo };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
