"use client";

import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AnswerWaiting, RetryNotice, type Waiting } from "@/components/chat/AnswerStatus";
import { HeldMessage } from "@/components/chat/DemoLimit";
import { MarkdownRenderer } from "@/components/chat/MarkdownRenderer";
import { answerChunks, BoardSentences, contentOf, MessageBubble } from "@/components/chat/MessageBubble";
import { shortSources, SourceReferences } from "@/components/chat/SourceReferences";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { HeldQuestion } from "@/lib/client/held-question";
import { useTutorName } from "@/lib/client/tutor-name";
import { captionOf, exchangeOf } from "./caption";
import { TavlaChatContext } from "./chat";

type Props = {
  messages: ChatUIMessage[];
  waiting?: Waiting | null;
  /** An answer is being written. */
  writing?: boolean;
  held?: HeldQuestion | null;
  heldStored?: boolean;
  onRetry?: () => void;
};

/** How long the live region stands empty before it is filled, so what comes with the board is read out. */
const SETTLE_MS = 100;

/**
 * On a phone, what stands under the board in place of the conversation: what the student sent last, and the sentences
 * of the step being played, each replacing the one before (at «Neste» it stays). An answer that has no steps on the
 * board is here whole, with its sources, and so is what waits: the tutor at work, a question that wasn't sent.
 */
export function TavlaCaption({ messages, waiting, writing, held, heldStored, onRetry }: Props) {
  const tutor = useTutorName();
  const tavla = useContext(TavlaChatContext);
  const { asked, answer } = exchangeOf(messages);
  const content = answer ? contentOf(answer) : null;
  const caption = captionOf(answer && content ? answerChunks(answer, content.text) : [], tavla?.played ?? 0);
  const sources = content?.sources ?? [];
  const count = shortSources(sources).length;
  const sourcesId = useId();

  // The sources stay as the student left them until they send something new.
  const [open, setOpen] = useState(false);
  const [wasWriting, setWasWriting] = useState(writing);
  if (wasWriting !== writing) {
    setWasWriting(writing);
    if (writing) setOpen(false);
  }

  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  // A new caption is read from its start.
  const box = useRef<HTMLDivElement>(null);
  const version = caption.current.at(-1)?.version ?? null;
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [version, asked?.id]);

  // Whether the caption goes on below its room: then it says so (it fades out at the bottom), so it never looks cut off.
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    resized?.observe(el);
    const changed = new MutationObserver(check);
    changed.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener("scroll", check);
      resized?.disconnect();
      changed.disconnect();
    };
  }, []);

  // Once the answer has begun, only what the tutor is doing now: the whole list would take the board's place.
  const busy = waiting?.progress?.steps.some((s) => s.state === "active");
  const wait: Waiting | null = waiting ? (busy ? { ...waiting, compact: true } : { label: waiting.label }) : null;
  const said = caption.current.length > 0;

  return (
    <>
      {((asked && !held) || count > 0) && (
        <div className="tavla2-tekst-topp">
          {asked && !held && (
            <div className="tavla2-du">
              <MessageBubble message={asked} compact />
            </div>
          )}
          {count > 0 && (
            <button
              type="button"
              className="tavla2-kilder"
              aria-expanded={open}
              aria-controls={sourcesId}
              onClick={() => setOpen((o) => !o)}
            >
              Kilder ({count})
            </button>
          )}
        </div>
      )}
      {/* Always in the page, so each new sentence is read out. Focusable while it says something: it can scroll. The
          cue that it goes on lies over it on a layer of its own: a mask on the caption would cut its focus ring. */}
      <div className="tavla2-tekstramme">
        <div
          ref={box}
          className="tavla2-teksting rollefarger"
          role="region"
          aria-label={`${tutor} sier`}
          aria-live="polite"
          tabIndex={said ? 0 : -1}
          data-fri={caption.free || undefined}
          data-innledning={caption.lead || undefined}
          data-mer={more || undefined}
        >
          {ready && answer && content && tavla && (
            <BoardSentences message={answer} chunks={caption.current} tavla={tavla} figures={content.figures} videos={content.videos} />
          )}
        </div>
        <div className="tavla2-mer" aria-hidden="true" />
      </div>
      {/* Each keyed by its own id and only ever added after the others: a player is never moved or made anew. */}
      {content && (
        <div>
          {caption.media.map((marker) => (
            <MarkdownRenderer key={marker} content={marker} figures={content.figures} videos={content.videos} />
          ))}
        </div>
      )}
      {count > 0 && (
        <div id={sourcesId} hidden={!open} className="pb-2">
          <SourceReferences sources={sources} />
        </div>
      )}
      {held && <HeldMessage held={held} stored={heldStored} />}
      {wait && (
        <div className="py-1.5 text-[0.9375rem]">
          <AnswerWaiting waiting={wait} />
        </div>
      )}
      {onRetry && <RetryNotice onRetry={onRetry} />}
    </>
  );
}
