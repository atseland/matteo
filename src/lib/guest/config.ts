/**
 * Guests: visitors who try Matteo without an account (mostly people looking at the project). They answer through the
 * demo tutor (src/lib/ai/demo.ts) on the owner's key, so everything they can use up is capped here. Guests are
 * untrusted strangers: anyone on the internet can become one.
 */
import { demoEnabled } from "@/lib/ai/demo";
import { devCodexEnabled } from "@/lib/ai/providers";
import { envInt } from "@/lib/env";

const MB = 1024 * 1024;

/**
 * Whether "Prøv uten konto" is offered: only when a guest can be answered (the demo tutor, or local testing through
 * the developer's Codex login). GUEST_DAILY_LIMIT=0 turns guests off.
 */
export function guestsEnabled(): boolean {
  return (demoEnabled() || devCodexEnabled()) && guestDailyLimit() > 0;
}

/** Answers per guest per day (UTC). The demo's total for everyone (TUTOR_DEMO_TOTAL_DAILY_LIMIT) applies too. */
export function guestAnswerLimit(): number {
  return envInt("TUTOR_GUEST_DAILY_LIMIT", 15);
}

/** New guest accounts per client address per day. */
export function guestPerIpDailyLimit(): number {
  return envInt("GUEST_PER_IP_DAILY_LIMIT", 5);
}

/** New guest accounts per day, for everyone together. */
export function guestDailyLimit(): number {
  return envInt("GUEST_DAILY_LIMIT", 100);
}

/** Guest accounts are deleted, with all their data, once they are this old. */
export function guestMaxAgeDays(): number {
  return envInt("GUEST_MAX_AGE_DAYS", 7, { min: 1 });
}

/** Stored images per guest, and for all guests together so they can't use up the room the students' photos need. */
export function guestImageQuotas() {
  return {
    userBytes: envInt("IMAGE_GUEST_QUOTA_MB", 20, { min: 1 }) * MB,
    guestTotalBytes: envInt("IMAGE_GUEST_TOTAL_QUOTA_MB", 1000, { min: 1 }) * MB,
  };
}
