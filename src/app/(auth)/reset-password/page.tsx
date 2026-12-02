"use client";

import { useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { validateEmail } from "@/lib/auth-forms";

export default function ResetPasswordPage() {
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  async function send() {
    const invalid = validateEmail(email);
    setEmailError(invalid);
    if (invalid) return;

    setPending(true);
    setError(null);
    const { error } = await authClient.requestPasswordReset({
      email: email.trim(),
      redirectTo: "/reset-password/new",
    });
    setPending(false);
    if (error) setError(authErrorMessage(error));
    else setSent(true);
  }

  if (sent) {
    return (
      <AuthCard
        title="Sjekk e-posten din"
        subtitle={
          <>
            Hvis det finnes en konto for <strong className="font-medium text-[var(--text-primary)]">{email.trim()}</strong>,
            har vi sendt en lenke for å velge nytt passord.
          </>
        }
        footer={<TextLink href="/login">Tilbake til innlogging</TextLink>}
      >
        <div className="space-y-3 text-sm text-[var(--text-secondary)]">
          <p>Fikk du ingen e-post? Det kan ta et minutt. Se også i søppelposten.</p>
          <FormError message={error} />
          <button
            type="button"
            disabled={pending}
            onClick={() => void send()}
            className="min-h-11 w-full rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] disabled:opacity-50"
          >
            {pending ? "Sender..." : "Send lenken på nytt"}
          </button>
          <button
            type="button"
            onClick={() => setSent(false)}
            className="inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)] hover:underline"
          >
            Bruk en annen e-postadresse
          </button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Tilbakestill passord"
      subtitle="Skriv inn e-postadressen din, så sender vi deg en lenke for å velge nytt passord."
      footer={<TextLink href="/login">Tilbake til innlogging</TextLink>}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Field
          label="E-post"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError}
        />
        <FormError message={error} />
        <SubmitButton pending={pending}>{pending ? "Sender..." : "Send lenke"}</SubmitButton>
      </form>
    </AuthCard>
  );
}
