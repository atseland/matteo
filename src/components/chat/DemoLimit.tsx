"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, useState } from "react";
import type { HeldQuestion } from "@/lib/client/held-question";
import type { DemoLimitInfo } from "@/lib/chat-types";
import { demoLimitText } from "@/lib/demo-limit";
import type { MessageSource } from "@/lib/repo/conversations";
import { PointerChip } from "./PointerChip";
import { shortSources } from "./SourceReferences";

/** The student's question that wasn't sent, where it would have been: still theirs, and ready for later. */
export function HeldMessage({ held, stored = true }: { held: HeldQuestion; stored?: boolean }) {
  return (
    <div className="flex justify-end">
      <div className="flex max-w-[88%] flex-col gap-1.5 rounded-[20px_20px_6px_20px] border-2 border-dashed border-[var(--border-hover)] bg-[var(--surface)] px-4 py-3 sm:max-w-[80%]">
        {held.imageId && (
          <Image src={`/api/images/${held.imageId}`} alt="Bildet du ville sende" width={480} height={480} unoptimized className="h-auto max-h-40 w-auto rounded-2xl" />
        )}
        {held.pointer && <PointerChip pointer={held.pointer} />}
        {held.text && (
          <p className="m-0 whitespace-pre-wrap">
            <span className="sr-only">Du, ikke sendt ennå: </span>
            {held.text}
          </p>
        )}
        <p className="m-0 flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          {stored ? "Ikke sendt. Ligger klar til i morgen." : "Ikke sendt. Ligger her så lenge siden er åpen."}
        </p>
      </div>
    </div>
  );
}

/**
 * In place of the input when today's demo answers are used up: which limit it was, somewhere to read on, and how to
 * go on without the limit.
 */
export function DemoLimitNotice({
  limit,
  held,
  stored = true,
  sources,
}: {
  limit: DemoLimitInfo;
  /** The question that waits, if there is one. */
  held: HeldQuestion | null;
  stored?: boolean;
  sources: MessageSource[];
}) {
  const heading = useId();
  const text = demoLimitText(limit, { held: Boolean(held), stored });
  // Two are enough to read on with, and leave the kept question in view on a phone.
  const reading = shortSources(sources)
    .filter((s) => s.url)
    .slice(0, 2);
  return (
    <section
      aria-labelledby={heading}
      className="mx-auto flex max-h-[70dvh] w-full max-w-3xl shrink-0 flex-col gap-3.5 overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] sm:mb-5 sm:rounded-3xl sm:border sm:px-6"
    >
      <div className="flex flex-col gap-1.5" role="status">
        <h2 id={heading} className="m-0 text-[1.375rem] font-semibold leading-tight">
          {text.title}
        </h2>
        <p className="m-0">{text.body}</p>
      </div>
      {reading.length > 0 && (
        <div className="flex flex-col items-start gap-2 rounded-2xl bg-[var(--surface-secondary)] px-3.5 py-3">
          <p className="m-0 text-[0.9375rem] font-semibold">Vil du jobbe videre nå?</p>
          <ul className="m-0 flex max-w-full list-none flex-wrap gap-2 p-0">
            {reading.map((s) => (
              <li key={s.key} className="max-w-full">
                <a
                  href={s.url!}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${s.path} (åpnes på NDLA i ny fane)`}
                  className="inline-flex min-h-11 max-w-full items-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 py-1 text-[0.9375rem] text-[var(--text-primary)] no-underline hover:bg-[var(--surface-tertiary)]"
                >
                  Les hos NDLA: {s.title}
                  {s.kind && ` · ${s.kind}`}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* A new account doesn't get this conversation, so a guest takes the question along themself. */}
      {limit.guest && held?.text && <CopyQuestion key={held.text} question={held.text} />}
      <Link
        href={text.action.href}
        className="flex min-h-[3.25rem] items-center justify-center rounded-full bg-[var(--accent)] px-5 text-center text-[1.0625rem] font-semibold text-[var(--on-accent)] no-underline hover:bg-[var(--accent-hover)]"
      >
        {text.action.label}
      </Link>
      <p className="m-0 text-center text-sm text-[var(--text-secondary)]">{text.note}</p>
    </section>
  );
}

function CopyQuestion({ question }: { question: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(question);
      setResult("copied");
    } catch {
      // No clipboard (an insecure address) or not allowed.
      setResult("failed");
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => void copy()}
        className="min-h-11 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-5 font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
      >
        Kopier spørsmålet
      </button>
      <p role="status" className="m-0 text-center text-sm text-[var(--text-secondary)] empty:hidden">
        {result === "copied" && "Kopiert. Lim det inn når du har laget kontoen."}
        {result === "failed" && "Kunne ikke kopiere. Marker teksten i spørsmålet og kopier den selv."}
      </p>
    </div>
  );
}
