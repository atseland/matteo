"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { LoadingDots } from "@/components/ui/LoadingDots";
import { prefersLessMotion } from "@/lib/client/display";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { HeldQuestion } from "@/lib/client/held-question";
import { MARKER } from "@/lib/ui-types";
import type { WaitStatus } from "@/lib/wait-steps";
import { HeldMessage } from "./DemoLimit";
import { MessageBubble } from "./MessageBubble";
import { PointingTip } from "./PointingTip";
import { WaitingSteps } from "./WaitingSteps";

type Props = {
  messages: ChatUIMessage[];
  /**
   * The tutor is answering: the steps of the answer when they are streamed here (`compact` once it has text),
   * otherwise dots, with what it is doing if there is something to say.
   */
  waiting?: { label?: string; progress?: WaitStatus; compact?: boolean } | null;
  /** The student's question that wasn't sent (the demo is used up). */
  held?: HeldQuestion | null;
  /** The waiting question is stored in this browser, not only on the page. */
  heldStored?: boolean;
  /** An answer is being written: the last one isn't finished. */
  writing?: boolean;
  /** The last message is the student's and has no answer: offer to send it again. */
  onRetry?: () => void;
  /** There are older messages than these: a button above the first one loads them. */
  older?: { loading: boolean; failed: boolean; onLoad: () => void };
  /**
   * The board v2's step shown (its version): the answer's newest sentence has just come with it, and is kept in view
   * above the input while the student follows the conversation.
   */
  revealed?: number;
};

/** Room above the answer when it is scrolled to the top, so the end of the question still shows. */
const ANSWER_MARGIN = 72;

const hasText = (m: ChatUIMessage) => m.parts.some((p) => p.type === "text" && p.text);

/** An answer with a display formula or a graph: something to point at. */
const pointable = (m: ChatUIMessage) =>
  m.role === "assistant" &&
  m.parts.some((p) => p.type === "data-figure" || (p.type === "text" && p.text.replace(MARKER, "").includes("$$")));

export function MessageList({ messages, waiting, onRetry, older, held, heldStored, writing, revealed }: Props) {
  const tutor = useTutorName();
  // The tip about pointing stands above the newest finished answer that has something to point at.
  const tipAt = messages.findLast((m, i) => pointable(m) && !(writing && i === messages.length - 1))?.id;
  const scrollRef = useRef<HTMLDivElement>(null);
  // Follow the newest answer until the student scrolls on their own.
  const follow = useRef(true);
  const count = useRef(messages.length);
  // Older messages loaded in front of the list must not move what the student is reading.
  const edges = useRef({ first: messages[0]?.id, last: messages.at(-1)?.id, height: 0 });
  const prepended = useRef(false);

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
      if (target > box.scrollTop + 1) box.scrollTo({ top: target, behavior: prefersLessMotion() ? "instant" : behavior });
    },
    [messages]
  );

  // Opening a conversation shows the start of the last answer.
  useLayoutEffect(() => {
    position("instant");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the list mounts
  }, []);

  // Messages added in front: keep the same message under the student's eye by moving the scroll by what was added.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const first = messages[0]?.id;
    const last = messages.at(-1)?.id;
    const before = edges.current;
    prepended.current = Boolean(box) && before.first !== undefined && first !== before.first && last === before.last;
    if (box && prepended.current) box.scrollTop += box.scrollHeight - before.height;
    edges.current = { first, last, height: box?.scrollHeight ?? 0 };
  }, [messages]);

  useEffect(() => {
    const added = messages.length !== count.current;
    count.current = messages.length;
    if (prepended.current) {
      prepended.current = false;
    } else if (added) {
      follow.current = true;
      position("smooth");
    } else if (follow.current) {
      position("instant");
    }
  }, [messages, position, waiting]);

  // A sentence that came with a step on the board: the newest one stands above the input, not behind it.
  useEffect(() => {
    if (revealed === undefined || !follow.current) return;
    const frame = requestAnimationFrame(() => {
      const sentences = scrollRef.current?.querySelectorAll<HTMLElement>("[data-sentence]");
      sentences?.[sentences.length - 1]?.scrollIntoView({ block: "nearest", behavior: prefersLessMotion() ? "instant" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealed]);

  // A question that wasn't sent is shown last, and the notice below takes room from the list: bring it into view.
  useEffect(() => {
    if (!held) return;
    follow.current = false;
    const frame = requestAnimationFrame(() => {
      const box = scrollRef.current;
      box?.scrollTo({ top: box.scrollHeight, behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [held, messages.length]);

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
      <div className="mx-auto max-w-3xl space-y-7 px-4 py-4 sm:px-6 sm:py-7">
        {older && (
          <div className="flex flex-col items-center gap-2 text-sm text-[var(--text-secondary)]">
            <button
              type="button"
              onClick={older.onLoad}
              disabled={older.loading}
              className="min-h-11 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-4 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] disabled:opacity-60"
            >
              {older.loading ? "Henter …" : "Vis eldre meldinger"}
            </button>
            {older.failed && <span role="alert">Kunne ikke hente eldre meldinger. Prøv igjen.</span>}
          </div>
        )}
        {messages.map((message) =>
          message.role === "assistant" && !hasText(message) ? null : (
            <div key={message.id} data-message-id={message.id}>
              {message.id === tipAt && <PointingTip />}
              <MessageBubble message={message} />
            </div>
          )
        )}
        {held && <HeldMessage held={held} stored={heldStored} />}
        {waiting?.progress ? (
          <WaitingSteps status={waiting.progress} compact={waiting.compact} />
        ) : (
          waiting && (
            <div className="flex items-center gap-3" role="status" aria-live="polite">
              <LoadingDots />
              {waiting.label && (
                <span className="text-sm text-[var(--text-secondary)] animate-fade-in">{waiting.label} …</span>
              )}
            </div>
          )
        )}
        {onRetry && (
          <div className="flex flex-wrap items-center justify-end gap-3 text-sm text-[var(--text-secondary)]">
            <span>{tutor} svarte ikke på denne meldingen.</span>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-11 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-4 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)]"
            >
              Send på nytt
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
