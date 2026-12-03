/**
 * The student's draft, sent ahead while they type (board v2): once the typing pauses, the server fetches the draft's
 * query embedding, so the search for the question doesn't wait for it when the question is sent
 * (src/app/api/chat/prefetch/route.ts). Fire and forget: a draft that isn't fetched only means the search waits as
 * before. Nothing is kept here but the last draft sent, to not send it twice.
 */
import { useEffect, useMemo } from "react";
import { MAX_MESSAGE_LENGTH, MIN_DRAFT_LENGTH } from "@/lib/chat-types";

/** How long the typing must pause before the draft goes. */
export const DRAFT_PAUSE_MS = 400;

export function createDraftPrefetcher(options: {
  send: (text: string) => void;
  pauseMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}) {
  const { send, pauseMs = DRAFT_PAUSE_MS } = options;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let timer: unknown;
  let last = "";
  return {
    /** The input changed: the draft goes once the typing has paused. */
    draft(text: string) {
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      const trimmed = text.trim();
      if (trimmed.length < MIN_DRAFT_LENGTH || trimmed.length > MAX_MESSAGE_LENGTH || trimmed === last) return;
      timer = setTimer(() => {
        timer = undefined;
        last = trimmed;
        send(trimmed);
      }, pauseMs);
    },
    cancel() {
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
    },
  };
}

function postDraft(text: string) {
  fetch("/api/chat/prefetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  }).catch(() => {
    // Only a head start: the question is searched when it is sent anyway.
  });
}

/** `draft(text)` for the composer's input, or undefined when drafts aren't sent (without the board v2). */
export function useDraftPrefetch(enabled: boolean): ((text: string) => void) | undefined {
  const prefetcher = useMemo(() => (enabled ? createDraftPrefetcher({ send: postDraft }) : null), [enabled]);
  useEffect(() => () => prefetcher?.cancel(), [prefetcher]);
  return prefetcher ? prefetcher.draft : undefined;
}
