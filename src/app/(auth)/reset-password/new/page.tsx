"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { passwordRuleProgress, validatePassword } from "@/lib/auth-forms";

function NewPasswordForm({ onDone }: { onDone: () => void }) {
  const params = useSearchParams();
  const token = params.get("token");
  const linkError = params.get("error");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    linkError || !token ? "Lenken er ugyldig eller utløpt. Be om en ny." : null
  );
  const [pending, setPending] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const invalid = validatePassword(password, "new");
    setPasswordError(invalid);
    if (invalid) return;

    setPending(true);
    setError(null);
    const { error } = await authClient.resetPassword({ token, newPassword: password });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Field
        label="Nytt passord"
        name="password"
        type="password"
        autoComplete="new-password"
        hint={passwordRuleProgress(password)}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={passwordError}
        disabled={!token}
      />
      <FormError message={error} />
      <SubmitButton pending={pending || !token}>
        {pending ? "Lagrer..." : "Lagre nytt passord"}
      </SubmitButton>
    </form>
  );
}

export default function NewPasswordPage() {
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <AuthCard
        title="Passordet er endret"
        subtitle="Nå kan du logge inn med det nye passordet. Var du logget inn på mobilen eller en annen maskin, må du logge inn på nytt der også."
      >
        <Link
          href="/login?reset=1"
          className="flex min-h-[3.25rem] w-full items-center justify-center rounded-full bg-[var(--accent)] px-5 text-[1.0625rem] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
        >
          Logg inn
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Velg nytt passord"
      footer={<TextLink href="/reset-password">Be om en ny lenke</TextLink>}
    >
      <Suspense>
        <NewPasswordForm onDone={() => setDone(true)} />
      </Suspense>
    </AuthCard>
  );
}
