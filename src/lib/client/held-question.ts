/**
 * A question the demo had no answer left for. It is kept in this browser, per conversation, until the student can send
 * it: shown as not sent, and put back into the input the next time (src/app/(app)/chat/[id]/page.tsx). Never sent
 * anywhere from here. It is removed when the server has taken it, when the conversation is deleted, at logout, and
 * after a week at the latest (a guest's no later than guest data is kept).
 */
import type { DemoLimitInfo } from "@/lib/chat-types";
import type { Pointer, PracticeChoice } from "@/lib/ui-types";

export type HeldQuestion = {
  text: string;
  /** The photo that was to go with it, already uploaded. */
  imageId?: string;
  pointer?: Pointer;
  /** A press on «Prøv en lignende» (`text` is its label): given back as the offer's button, never as text to send. */
  practice?: { choice: PracticeChoice; offer: string };
  limit: DemoLimitInfo;
};

type Kept = HeldQuestion & { expiresAt: number };

/** The longest a question is kept. */
export const HELD_MAX_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The input with a question put back into it: what the student has written since stays, below it. */
export function withRestored(draft: string, question: string): string {
  if (!question || draft.startsWith(question)) return draft || question;
  return draft.trim() ? `${question}\n${draft}` : question;
}

const PREFIX = "matteo:usendt:";

function write(conversationId: string, kept: Kept): boolean {
  try {
    window.localStorage.setItem(PREFIX + conversationId, JSON.stringify(kept));
    return true;
  } catch {
    return false;
  }
}

/** What is stored under a key, or null when it isn't a kept question or its time is up. */
function parse(raw: string | null): Kept | null {
  try {
    const value = JSON.parse(raw ?? "null");
    const known = ["student", "guests", "everyone"].includes(value?.limit?.scope);
    const whole = typeof value?.text === "string" && known && typeof value.limit.limit === "number";
    return whole && typeof value.expiresAt === "number" && value.expiresAt > Date.now() ? value : null;
  } catch {
    return null;
  }
}

/** Remove every kept question whose time is up, also those of conversations that are never opened again. */
function removeExpired() {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX) && !parse(window.localStorage.getItem(key))) window.localStorage.removeItem(key);
    }
  } catch {}
}

/**
 * Keep a question. `guestDays` is how long a guest's data is kept; null for a student with an account. False when the
 * browser couldn't store it (storage missing, full or blocked, as in a private window): then it is only kept while the
 * page is open.
 */
export function saveHeld(conversationId: string, held: HeldQuestion, { guestDays = null }: { guestDays?: number | null } = {}): boolean {
  const days = Math.min(HELD_MAX_DAYS, guestDays ?? HELD_MAX_DAYS);
  return write(conversationId, { ...held, expiresAt: Date.now() + days * DAY_MS });
}

/** The question as the student is sending it now, over the kept one, which keeps its time. */
export function updateHeld(conversationId: string, sent: Pick<HeldQuestion, "text" | "imageId" | "pointer">) {
  const kept = readKept(conversationId);
  if (kept) write(conversationId, { ...sent, limit: kept.limit, expiresAt: kept.expiresAt });
}

function readKept(conversationId: string): Kept | null {
  removeExpired();
  try {
    return parse(window.localStorage.getItem(PREFIX + conversationId));
  } catch {
    return null;
  }
}

export function readHeld(conversationId: string): HeldQuestion | null {
  const kept = readKept(conversationId);
  if (!kept) return null;
  const { expiresAt, ...held } = kept;
  void expiresAt;
  return held;
}

/**
 * Follows a kept question from the input to the server. The stored copy is removed only when the server has taken a
 * message made from it, so a send that fails loses nothing.
 */
export function followResend(conversationId: string) {
  // `inInput`: the kept question is given back to the input. `sending`: a message made from it is on its way.
  let inInput = false;
  let sending = false;
  const taken = () => {
    if (!sending) return;
    inInput = sending = false;
    clearHeld(conversationId);
  };
  return {
    givenBack() {
      inInput = true;
    },
    /** The input is sent. While the kept question is in it, that is what the stored copy becomes. */
    send(sent: Pick<HeldQuestion, "text" | "imageId" | "pointer">) {
      sending = inInput;
      if (sending) updateHeld(conversationId, sent);
    },
    /** Something else than the input is sent (a question from the board). */
    sendOther() {
      sending = false;
    },
    /** The server has saved the message. */
    taken,
    /** The server turned the message down, and it is back in the input. */
    turnedDown() {
      sending = false;
    },
    /** The server never answered: the stored copy stays, and what is written next is something else. */
    unanswered() {
      inInput = false;
    },
    /** The question is kept anew, outside the input. */
    keptAgain() {
      inInput = sending = false;
    },
  };
}

export function clearHeld(conversationId: string) {
  try {
    window.localStorage.removeItem(PREFIX + conversationId);
  } catch {}
}

export function clearAllHeld() {
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(PREFIX)) window.localStorage.removeItem(key);
  } catch {}
}
