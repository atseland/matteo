"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/http";
import { markWelcomed } from "@/lib/repo/settings";
import { CONNECT_INTENTS } from "@/lib/connect-intent";

/** Where «Kom i gang» can lead: the chat, or the settings opened on the way to connect the student chose. */
const DESTINATIONS = new Set(["/chat", ...CONNECT_INTENTS.map((intent) => `/settings?koble=${intent}`)]);

/** The student chose how to start: «Kom i gang» is done, and /chat no longer sends them back to it. */
export async function finishWelcome(formData: FormData) {
  // With the headers, as in the route handlers: an unconfirmed address counts as no user where something is stored.
  const user = await getUser(await headers());
  if (!user) redirect("/login");
  await markWelcomed(user.id);
  const to = formData.get("to");
  redirect(typeof to === "string" && DESTINATIONS.has(to) ? to : "/chat");
}
