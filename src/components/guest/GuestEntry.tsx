"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { daysLabel } from "@/lib/guest/messages";

/**
 * «Prøv uten konto»: creates a guest account and opens the chat. `button` is for the login page; `link` is the quieter
 * line under the sign-up form.
 */
export function GuestEntry({ days, variant = "button" }: { days: number; variant?: "button" | "link" }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.anonymous();
    // A guest who is back on this page already has the account: go on to the chat.
    if (error && error.code !== "ANONYMOUS_USERS_CANNOT_SIGN_IN_AGAIN_ANONYMOUSLY") {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    router.replace("/chat");
    router.refresh();
  }

  const label = pending ? "Gjør klart..." : "Prøv uten konto";
  // --error-strong: in the light theme darker than --error, which is below 4.5:1 on the login card and the sign-up
  // page's grey background.
  const failure = error && (
    <p role="alert" className="mt-2 text-sm text-[var(--error-strong)]">
      {error}
    </p>
  );

  if (variant === "link") {
    return (
      <div>
        <p>
          Bare nysgjerrig?{" "}
          <button
            type="button"
            onClick={() => void start()}
            disabled={pending}
            className="inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
          >
            {label}
          </button>
        </p>
        {failure}
      </div>
    );
  }

  return (
    <div className="mt-4 border-t border-[var(--border)] pt-4 text-center">
      <button
        type="button"
        onClick={() => void start()}
        disabled={pending}
        className="min-h-11 w-full rounded-xl border border-[var(--border)] py-2.5 text-[15px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] disabled:opacity-50"
      >
        {label}
      </button>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Ingen registrering. Se eksempler og still egne spørsmål. Alt slettes etter {daysLabel(days)}.
      </p>
      {failure}
    </div>
  );
}
