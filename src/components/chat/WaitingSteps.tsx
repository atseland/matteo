"use client";

import { useId } from "react";
import { useTutorName } from "@/lib/client/tutor-name";
import type { WaitStatus, WaitStep } from "@/lib/wait-steps";
import { shortSources } from "./SourceReferences";

/** The step's sign: done, happening now (turning, unless the student wants less motion) or still to come. */
function StepMark({ state }: { state: WaitStep["state"] }) {
  if (state === "done")
    return (
      <svg role="img" aria-label="Ferdig" width="24" height="24" viewBox="0 0 22 22" className="shrink-0">
        <circle cx="11" cy="11" r="11" fill="var(--accent)" />
        <path d="M6.5 11.5l3 3 6-6.5" fill="none" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  if (state === "active")
    return (
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" className="shrink-0 animate-spin [animation-duration:1.4s]">
        <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--accent-light)" strokeWidth="3" />
        <path d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg role="img" aria-label="Gjenstår" width="24" height="24" viewBox="0 0 24 24" className="shrink-0">
      <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--border-hover)" strokeWidth="2" strokeDasharray="3 3" />
    </svg>
  );
}

function Step({ step }: { step: WaitStep }) {
  const [source] = shortSources(step.source ? [step.source] : []);
  return (
    <li
      aria-current={step.state === "active" ? "step" : undefined}
      className={`flex items-start gap-3 ${step.state === "active" ? "font-semibold" : step.state === "todo" ? "text-[var(--text-secondary)]" : ""}`}
    >
      <StepMark state={step.state} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <span>
          {step.label}
          {source ? ":" : step.state === "active" ? " …" : ""}
        </span>
        {source &&
          (source.url ? (
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${source.path} (åpnes på NDLA i ny fane)`}
              className="-my-2.5 inline-flex min-h-11 max-w-full items-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[0.9375rem] font-normal text-[var(--text-primary)] no-underline hover:bg-[var(--surface-secondary)]"
            >
              <span className="min-w-0 truncate">{source.title}</span>
              {source.kind && <span className="ml-1 shrink-0">· {source.kind}</span>}
            </a>
          ) : (
            <span className="font-normal">
              {source.title}
              {source.kind && ` · ${source.kind}`}
            </span>
          ))}
      </div>
    </li>
  );
}

/**
 * What the tutor is doing while the student waits. Before the answer has text, the whole list; once it has, a tool
 * that runs in the middle of it shows only itself (`compact`). A screen reader is told the current step only.
 */
export function WaitingSteps({ status, compact }: { status: WaitStatus; compact?: boolean }) {
  const tutor = useTutorName();
  const heading = useId();
  const current = status.steps.find((s) => s.state === "active");
  const announce = (
    <p className="sr-only" role="status">
      {current ? `${current.label} …` : ""}
    </p>
  );
  if (compact) {
    return (
      <>
        {announce}
        <ol className="m-0 list-none p-0 text-[0.9375rem]">{current && <Step step={current} />}</ol>
      </>
    );
  }
  return (
    <section
      aria-labelledby={heading}
      className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-6 sm:py-5"
    >
      {announce}
      <h2 id={heading} className="m-0 text-[1.0625rem] font-semibold">
        {tutor} jobber med svaret
      </h2>
      <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
        {status.steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </ol>
      <p className="m-0 border-t border-[var(--border)] pt-3.5 text-[0.9375rem] text-[var(--text-secondary)]">
        Dette kan ta opptil 40 sekunder. Du kan skrive videre mens du venter.
      </p>
    </section>
  );
}
