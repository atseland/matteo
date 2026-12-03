import { envInt } from "@/lib/env";
import { isUuid, jsonError, rateLimited, requireUser } from "@/lib/http";
import { MailNotConfiguredError, sendMail } from "@/lib/mail";
import { cameraUrl } from "@/lib/phone-link";
import { checkRateLimit } from "@/lib/rate-limit";
import { getConversation } from "@/lib/repo/conversations";
import { getOwnAddress } from "@/lib/repo/users";

/** Mails with a conversation link per student per hour. */
const PHONE_LINK_LIMIT = 5;

/** Mails with a conversation link per day for everyone, so account mail (confirmation, password reset) keeps room. */
const dailyLimit = () => envInt("PHONE_LINK_DAILY_LIMIT", 100);
const DAY_MS = 24 * 3_600_000;

const NOT_SENT = "Vi fikk ikke sendt e-posten. Prøv igjen om litt, eller bruk QR-koden.";

/**
 * Send the link to a conversation's camera page to the student's own, confirmed e-mail address: for a phone that
 * can't read the QR code. The request says only which conversation; the address and the site come from the server.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/conversations/[id]/phone-link">) {
  const session = await requireUser(request.headers);
  if ("response" in session) return session.response;
  const { user } = session;

  const { id } = await ctx.params;
  const conversation = isUuid(id) ? await getConversation(user.id, id) : null;
  if (!conversation) return jsonError(404, "Fant ikke samtalen.");

  const address = await getOwnAddress(user.id);
  if (!address || address.isAnonymous) return jsonError(403, "Som gjest har du ingen e-postadresse vi kan sende til.");
  if (!address.emailVerified) return jsonError(403, "E-postadressen din er ikke bekreftet, så vi kan ikke sende dit.");

  // Never the request's Host header, which the sender chooses.
  const site = process.env.BETTER_AUTH_URL;
  if (!site) {
    console.error("[phone-link] OPERATIONS: BETTER_AUTH_URL is not set, so no link can be mailed");
    return jsonError(503, NOT_SENT);
  }

  const limit = await checkRateLimit(`phone-link:${user.id}`, PHONE_LINK_LIMIT);
  if (!limit.allowed) {
    return rateLimited(
      limit.retryAfterSeconds,
      `Du har fått flere lenker den siste timen. Prøv igjen om ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
    );
  }

  // Counted after the student's own limit, so one student's refused requests don't use up everyone's mail.
  const everyone = await checkRateLimit("phone-link:all", dailyLimit(), DAY_MS);
  if (!everyone.allowed) {
    return rateLimited(everyone.retryAfterSeconds, "Vi kan ikke sende flere lenker i dag. Bruk QR-koden i stedet.");
  }

  try {
    await sendMail({
      to: address.email,
      subject: "Send bilde fra mobilen til Matteo",
      text: [
        "Hei!",
        "",
        `Åpne denne lenken på mobilen for å sende et bilde til samtalen «${conversation.title.replace(/\s+/g, " ")}»:`,
        cameraUrl(site, id),
        "",
        "Du må være logget inn på mobilen med samme konto. Har du ikke bedt om denne e-posten, kan du se bort fra den.",
      ].join("\n"),
    });
  } catch (error) {
    // sendMail logs a missing SMTP_URL itself; an SMTP error's text can hold the address, so only its name is logged.
    if (!(error instanceof MailNotConfiguredError)) {
      console.error(`[phone-link] mail failed: ${error instanceof Error ? error.name : "unknown error"}`);
    }
    return jsonError(503, NOT_SENT);
  }
  return Response.json({ ok: true, sentTo: address.email });
}
