"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Wordmark } from "@/components/brand/Logo";

/**
 * Shared frame for the login, signup and password pages: the dark squared-paper panel with the wordmark and what the
 * app is, and the form on paper beside it (above it on a phone, where the panel is short).
 */
export function AuthCard({
  title,
  subtitle,
  intro,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  /** What the app is, in the panel. */
  intro?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--paper)] md:flex-row">
      <div className="on-dark grid-paper flex flex-col gap-4 px-6 py-6 text-[var(--sidebar-text)] md:min-h-dvh md:flex-[1_1_26rem] md:justify-between md:gap-10 md:p-14">
        <Link href="/" className="flex min-h-11 items-center self-start rounded-lg" aria-label="Matteo, til forsiden">
          <span className="md:hidden">
            <Wordmark onDark size="md" />
          </span>
          <span className="hidden md:inline">
            <Wordmark onDark size="lg" />
          </span>
        </Link>
        {intro && (
          <p className="max-w-[17em] text-[1.0625rem] font-medium leading-snug md:text-[2.125rem] md:leading-[1.3] md:tracking-tight">
            {intro}
          </p>
        )}
        <p className="hidden text-[0.9375rem] text-[var(--sidebar-text-muted)] md:block">
          Bygger på læringsressursene til NDLA. Utregningene blir kontrollert.
        </p>
      </div>
      <main className="flex flex-1 flex-col items-center px-4 py-8 sm:px-6 md:flex-[1_1_30rem] md:justify-center md:py-14">
        <div className="flex w-full max-w-[26.25rem] flex-col gap-6">
          <div>
            <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight md:text-[2rem]">{title}</h1>
            {subtitle && <p className="mt-2 text-[var(--text-secondary)]">{subtitle}</p>}
          </div>
          {children}
          {footer && <div className="flex flex-col items-center gap-1 text-center">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

const inputClass =
  "h-12 w-full min-w-0 rounded-xl bg-[var(--surface)] px-3.5 text-[max(16px,1rem)] text-[var(--text-primary)] disabled:opacity-60";

type FieldProps = {
  label: string;
  /** Shown under the field, e.g. the password rule. An error takes its place. */
  hint?: React.ReactNode;
  error?: string | null;
} & React.InputHTMLAttributes<HTMLInputElement>;

/** A labelled input with its own hint and error, both read out with the field. A password can be shown. */
export function Field({ label, hint, error, type, ...props }: FieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const describedBy = [hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium text-[var(--text-primary)]">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          {...props}
          id={id}
          type={isPassword && visible ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${inputClass} ${error ? "border-2 border-[var(--error)]" : "border border-[var(--border-hover)]"}`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-pressed={visible}
            aria-controls={id}
            aria-label={visible ? "Skjul passordet" : "Vis passordet"}
            className="h-12 min-w-[4.5rem] shrink-0 rounded-xl border border-[var(--border-hover)] bg-[var(--surface)] px-3 font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
          >
            {visible ? "Skjul" : "Vis"}
          </button>
        )}
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[0.9375rem] text-[var(--text-secondary)]">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-2 text-[0.9375rem] text-[var(--error)]">
          <ErrorIcon />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

function ErrorIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="mt-0.5 shrink-0">
      <circle cx="10" cy="10" r="9" fill="currentColor" />
      <path d="M10 5.5v5.5" stroke="var(--paper)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="10" cy="14" r="1.2" fill="var(--paper)" />
    </svg>
  );
}

export function SubmitButton({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-[3.25rem] w-full rounded-full bg-[var(--accent)] px-5 text-[1.0625rem] font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
    >
      {children}
    </button>
  );
}

export function FormError({ message, children }: { message: string | null; children?: React.ReactNode }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl bg-[var(--error-bg)] px-3.5 py-3 text-[0.9375rem] text-[var(--error)]">
      <ErrorIcon />
      <div>
        <p>{message}</p>
        {children}
      </div>
    </div>
  );
}

export function FormNotice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-xl bg-[var(--accent-light)] px-3.5 py-3 text-[0.9375rem] text-[var(--accent-text)]">
      {children}
    </p>
  );
}

/** A text link with a touch target of at least 44px, without changing how the line looks. */
export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
    >
      {children}
    </Link>
  );
}
