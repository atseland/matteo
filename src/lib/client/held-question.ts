/**
 * A question the demo had no answer left for. It is kept in this browser, per conversation, until the student can send
 * it: shown as not sent, and put back into the input the next time (src/app/(app)/chat/[id]/page.tsx). Never sent
 * anywhere from here. Logging out removes them all.
 */
import type { DemoLimitInfo } from "@/lib/chat-types";
import type { Pointer } from "@/lib/ui-types";

export type HeldQuestion = {
  text: string;
  /** The photo that was to go with it, already uploaded. */
  imageId?: string;
  pointer?: Pointer;
  limit: DemoLimitInfo;
};

/** The input with a question put back into it: what the student has written since stays, below it. */
export function withRestored(draft: string, question: string): string {
  if (!question || draft.startsWith(question)) return draft || question;
  return draft.trim() ? `${question}\n${draft}` : question;
}

const PREFIX = "matteo:usendt:";

/** Storage can be missing, full or blocked (a private window): then the question is only kept while the page is open. */
export function saveHeld(conversationId: string, held: HeldQuestion): boolean {
  try {
    window.localStorage.setItem(PREFIX + conversationId, JSON.stringify(held));
    return true;
  } catch {
    return false;
  }
}

export function readHeld(conversationId: string): HeldQuestion | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(PREFIX + conversationId) ?? "null");
    const known = ["student", "guests", "everyone"].includes(value?.limit?.scope);
    return typeof value?.text === "string" && known && typeof value.limit.limit === "number" ? value : null;
  } catch {
    return null;
  }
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
