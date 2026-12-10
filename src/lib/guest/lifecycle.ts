/** What happens when someone becomes a guest. Called by Better Auth (src/lib/auth.ts). */
import { createHmac } from "node:crypto";
import { APIError, getIP } from "better-auth/api";
import { describeError } from "@/lib/chat-log";
import { checkRateLimit } from "@/lib/rate-limit";
import { createConversation } from "@/lib/repo/conversations";
import { deleteExpiredGuests, insertExampleConversations } from "@/lib/repo/guests";
import { guestDailyLimit, guestMaxAgeDays, guestPerIpDailyLimit, guestsEnabled } from "./config";
import { loadExampleConversations } from "./examples";
import { GUEST_ERRORS } from "./messages";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The most expired guests removed while a new one waits; `npm run guests:cleanup` removes the rest. */
const CLEANUP_PER_NEW_GUEST = 20;

/**
 * The client's address as Caddy passes it on: X-Forwarded-For with exactly one address. Caddy replaces whatever the
 * client sent in that header (deploy/Caddyfile), and only Caddy can reach the app. getIP refuses a list of addresses
 * and groups IPv6 by /64, since one visitor has a whole /64. Anything else shares one allowance.
 */
export function clientAddress(headers: Headers | undefined): string {
  return (headers && getIP(headers, {})) || "unknown";
}

/** The address is not stored as it is in the rate limit's key. */
export function guestAddressKey(address: string): string {
  const digest = createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update(address).digest("base64url");
  return `guest-ip:${digest.slice(0, 32)}`;
}

const refuse = (status: "FORBIDDEN" | "TOO_MANY_REQUESTS", error: { code: string; message: string }) =>
  APIError.from(status, error);

/** Throws unless one more guest may be created now: per client address first, then for everyone together. */
export async function admitGuest(headers: Headers | undefined) {
  if (!guestsEnabled()) throw refuse("FORBIDDEN", GUEST_ERRORS.disabled);
  const own = await checkRateLimit(guestAddressKey(clientAddress(headers)), guestPerIpDailyLimit(), DAY_MS);
  if (!own.allowed) throw refuse("TOO_MANY_REQUESTS", GUEST_ERRORS.addressLimit);
  const all = await checkRateLimit("guest:everyone", guestDailyLimit(), DAY_MS);
  if (!all.allowed) throw refuse("TOO_MANY_REQUESTS", GUEST_ERRORS.dailyLimit);
}

/**
 * Give the new guest the example conversations and, above them, a new empty one to start in, and clear out some
 * expired guests. None of it may stop the guest from getting in, so failures are only logged.
 */
export async function welcomeGuest(userId: string) {
  try {
    await insertExampleConversations(userId, await loadExampleConversations());
  } catch (error) {
    console.error(`[guest] examples failed: ${describeError(error)}`);
  }
  // The examples are dated just before now, so this one is the newest: the one /chat opens.
  try {
    await createConversation(userId);
  } catch (error) {
    console.error(`[guest] new conversation failed: ${describeError(error)}`);
  }
  try {
    await deleteExpiredGuests({ maxAgeDays: guestMaxAgeDays(), limit: CLEANUP_PER_NEW_GUEST });
  } catch (error) {
    console.error(`[guest] cleanup failed: ${describeError(error)}`);
  }
}
