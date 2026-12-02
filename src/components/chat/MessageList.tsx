"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { LoadingDots } from "@/components/ui/LoadingDots";
import type { ChatUIMessage } from "@/lib/chat-types";
import { MessageBubble } from "./MessageBubble";

type Props = {
  messages: ChatUIMessage[];
  /** The tutor is answering: dots, with what it is doing if there is something to say. */
  waiting?: { label?: string } | null;
  /** The last message is the student's and has no answer: offer to send it again. */
  onRetry?: () => void;
};

/** Room above the answer when it is scrolled to the top, so the end of the question still shows. */
const ANSWER_MARGIN = 72;

const hasText = (m: ChatUIMessage) => m.parts.some((p) => p.type === "text" && p.text);

export function MessageList({ messages, waiting, onRetry }: Props) {
  const tutor = useTutorName();
  const scrollRef = useRef<HTMLDivElement>(null);
  // Follow the newest answer until the student scrolls on their own.
  const follow = useRef(true);
  const count = useRef(messages.length);

  /**
   * Show the newest answer from its start: scroll down as it grows, but stop when its first line reaches the top, so a
   * long answer is read from the beginning instead of the view jumping to its end. Only ever scrolls down.
   */
  const position = useCallback(
    (behavior: ScrollBehavior) => {
      const box = scrollRef.current;
      if (!box) return;
      const last = messages.at(-1);
      const bottom = box.scrollHeight - box.clientHeight;
      let target = bottom;
      if (last?.role === "assistant") {
        const answer = box.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(last.id)}"]`);
        if (answer) {
          const top = answer.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
          target = Math.min(bottom, top - ANSWER_MARGIN);
        }
      }
      if (target > box.scrollTop + 1) box.scrollTo({ top: target, behavior });
    },
    [messages]
  );

  // Opening a conversation shows the start of the last answer.
  useLayoutEffect(() => {
    position("instant");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the list mounts
  }, []);

  useEffect(() => {
    const added = messages.length !== count.current;
    count.current = messages.length;
    if (added) {
      follow.current = true;
      position("smooth");
    } else if (follow.current) {
      position("instant");
    }
  }, [messages, position, waiting]);

  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const stop = () => (follow.current = false);
    box.addEventListener("wheel", stop, { passive: true });
    box.addEventListener("touchmove", stop, { passive: true });
    return () => {
      box.removeEventListener("wheel", stop);
      box.removeEventListener("touchmove", stop);
    };
  }, []);

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
        {messages.map((message) =>
          message.role === "assistant" && !hasText(message) ? null : (
            <div key={message.id} data-message-id={message.id}>
              <MessageBubble message={message} />
            </div>
          )
        )}
        {waiting && (
          <div className="flex items-center gap-3" role="status" aria-live="polite">
            <LoadingDots />
            {waiting.label && (
              <span className="text-sm text-[var(--text-secondary)] animate-fade-in">{waiting.label} …</span>
            )}
          </div>
        )}
        {onRetry && (
          <div className="flex flex-wrap items-center justify-end gap-3 text-sm text-[var(--text-secondary)]">
            <span>{tutor} svarte ikke på denne meldingen.</span>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-11 rounded-xl border border-[var(--border)] px-4 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] sm:min-h-9"
            >
              Send på nytt
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
