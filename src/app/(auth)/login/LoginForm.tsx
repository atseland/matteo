"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, Field, FormError, FormNotice, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { GuestEntry } from "@/components/guest/GuestEntry";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { APP_INTRO, validateEmail, validatePassword } from "@/lib/auth-forms";

type Errors = { email?: string | null; password?: string | null };

export function LoginForm({
  next,
  passwordReset,
  emailVerified = false,
  guestDays = null,
}: {
  next: string | null;
  passwordReset: boolean;
  emailVerified?: boolean;
  /** Set when the app can be tried without an account: how long a guest's data is kept. */
  guestDays?: number | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fieldErrors = { email: validateEmail(email), password: validatePassword(password, "current") };
    setErrors(fieldErrors);
    if (fieldErrors.email || fieldErrors.password) return;

    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.email({ email: email.trim(), password });
    if (error) {
      // Keep what was typed, so a typo is quick to fix.
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    router.replace(next ?? "/chat");
    router.refresh();
  }

  return (
    <AuthCard
      title="Logg inn"
      intro={APP_INTRO}
      footer={
        <>
          <p>
            Har du ikke konto? <TextLink href="/signup">Registrer deg</TextLink>
          </p>
          <p>
            <TextLink href="/reset-password">Glemt passord?</TextLink>
          </p>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {passwordReset && <FormNotice>Passordet er endret. Logg inn med det nye passordet.</FormNotice>}
        {emailVerified && !passwordReset && <FormNotice>E-postadressen er bekreftet. Logg inn for å komme i gang.</FormNotice>}
        {next && !passwordReset && !emailVerified && <FormNotice>Logg inn for å fortsette der du var.</FormNotice>}
        <Field
          label="E-post"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <Field
          label="Passord"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <FormError message={error} />
        <SubmitButton pending={pending}>{pending ? "Logger inn..." : "Logg inn"}</SubmitButton>
      </form>
      {guestDays !== null && <GuestEntry days={guestDays} />}
    </AuthCard>
  );
}
