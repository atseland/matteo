"use client";

import Link from "next/link";
import { useId, useState } from "react";

/** Shared frame for the login, signup and password pages. */
export function AuthCard({
  title,
  subtitle,
  intro,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  /** A line above the card, for what the app is. */
  intro?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--surface-secondary)] px-4 py-8">
      <div className="w-full max-w-sm">
        <Link
          href="/"
          className="mb-2 block text-center text-sm font-semibold tracking-tight text-[var(--text-primary)]"
        >
          Mattelæreren
        </Link>
        {intro && (
          <p className="mx-auto mb-6 max-w-xs text-center text-sm leading-relaxed text-[var(--text-secondary)]">
            {intro}
          </p>
        )}
        {!intro && <div className="mb-4" />}
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-input)] sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && (
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">{subtitle}</p>
          )}
          <div className="mt-6">{children}</div>
        </div>
        {footer && (
          <div className="mt-4 space-y-1 text-center text-sm text-[var(--text-secondary)]">
            {footer}
          </div>
        )}
      </div>
    </main>
  );
}

const inputClass =
  "w-full rounded-xl border bg-[var(--surface)] px-3.5 py-2.5 text-base outline-none transition-shadow focus:border-[var(--border-hover)] focus:shadow-[var(--shadow-input-focus)] disabled:opacity-60 pointer-fine:text-[15px]";

type FieldProps = {
  label: string;
  /** Shown under the field before anything goes wrong, e.g. the password rule. */
  hint?: string;
  error?: string | null;
} & React.InputHTMLAttributes<HTMLInputElement>;

/** A labelled input with its own hint and error, both read out with the field. */
export function Field({ label, hint, error, type, ...props }: FieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;

  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-[var(--text-primary)]">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          {...props}
          id={id}
          type={isPassword && visible ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${inputClass} ${isPassword ? "pr-14" : ""} ${
            error ? "border-[var(--error)]" : "border-[var(--border)]"
          }`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-pressed={visible}
            aria-label={visible ? "Skjul passord" : "Vis passord"}
            title={visible ? "Skjul passord" : "Vis passord"}
            className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] pointer-coarse:w-14"
          >
            {visible ? (
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                <path d="m2 2 20 20" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            )}
          </button>
        )}
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-[var(--text-secondary)]">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-[var(--error)]">
          {error}
        </p>
      )}
    </div>
  );
}

export function SubmitButton({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 w-full rounded-xl bg-[var(--text-primary)] py-2.5 text-[15px] font-medium text-[var(--surface)] transition-opacity hover:opacity-90 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function FormError({ message, children }: { message: string | null; children?: React.ReactNode }) {
  if (!message) return null;
  return (
    <div role="alert" className="text-sm text-[var(--error)]">
      <p>{message}</p>
      {children}
    </div>
  );
}

export function FormNotice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-xl bg-[var(--accent-light)] px-3.5 py-2.5 text-sm text-[var(--accent-hover)]">
      {children}
    </p>
  );
}

/** A text link with a touch target of at least 44px, without changing how the line looks. */
export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)] hover:underline"
    >
      {children}
    </Link>
  );
}
