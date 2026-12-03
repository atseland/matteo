"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import { LoadingDots } from "@/components/ui/LoadingDots";
import type { WaitStatus } from "@/lib/wait-steps";
import { WaitingSteps } from "./WaitingSteps";

/**
 * The tutor is answering: the steps of the answer when they are streamed here (`compact` once it has text), otherwise
 * dots, with what it is doing if there is something to say.
 */
export type Waiting = { label?: string; progress?: WaitStatus; compact?: boolean };

export function AnswerWaiting({ waiting }: { waiting: Waiting }) {
  if (waiting.progress) return <WaitingSteps status={waiting.progress} compact={waiting.compact} />;
  return (
    <div className="flex items-center gap-3" role="status" aria-live="polite">
      <LoadingDots />
      {waiting.label && <span className="text-sm text-[var(--text-secondary)] animate-fade-in">{waiting.label} …</span>}
    </div>
  );
}

/** The student's last message has no answer: offer to send it again. */
export function RetryNotice({ onRetry }: { onRetry: () => void }) {
  const tutor = useTutorName();
  return (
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
  );
}
