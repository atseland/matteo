"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, Field, FormError, FormNotice, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { GuestEntry } from "@/components/guest/GuestEntry";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { APP_INTRO, PASSWORD_RULE, validateEmail, validatePassword } from "@/lib/auth-forms";

type Errors = { email?: string | null; password?: string | null };

export function SignupForm({
  demo,
  verifyEmail,
  guestDays = null,
}: {
  demo: boolean;
  verifyEmail: boolean;
  /** Set when the app can be tried without an account: how long a guest's data is kept. */
  guestDays?: number | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<{ message: string; accountExists: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  // Set when the account needs its e-mail address confirmed before the first login.
  const [checkMail, setCheckMail] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fieldErrors = { email: validateEmail(email), password: validatePassword(password, "new") };
    setErrors(fieldErrors);
    if (fieldErrors.email || fieldErrors.password) return;

    setPending(true);
    setError(null);
    const address = email.trim();
    const { error } = await authClient.signUp.email({
      email: address,
      password,
      name: address.split("@")[0],
      // Where the confirmation link leads once it has been opened.
      callbackURL: "/login?verified=1",
    });
    if (error) {
      setError({
        message: authErrorMessage(error),
        accountExists: error.code?.startsWith("USER_ALREADY_EXISTS") ?? false,
      });
      setPending(false);
      return;
    }
    if (verifyEmail) {
      setCheckMail(address);
      setPending(false);
      return;
    }
    // New users see how to get started (the demo, or connecting an AI account) before their first chat.
    router.replace("/settings?welcome=1");
    router.refresh();
  }

  if (checkMail) {
    return (
      <AuthCard
        title="Sjekk e-posten din"
        intro={APP_INTRO}
        footer={
          <p>
            Bekreftet? <TextLink href="/login">Logg inn</TextLink>
          </p>
        }
      >
        <FormNotice>
          Vi har sendt en lenke til {checkMail}. Åpne den for å bekrefte adressen, så er du i gang. Finner du den ikke,
          sjekk søppelposten. Lenken virker i én time.
        </FormNotice>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Registrer deg"
      intro={APP_INTRO}
      subtitle={
        demo
          ? "Det er gratis, og du kan prøve med en gang. Senere kan du koble til din egen AI-konto om du vil."
          : "Det er gratis å registrere seg. Etterpå kobler du til en AI-konto, for eksempel ChatGPT, som svarer deg."
      }
      footer={
        <>
          <p>
            Har du allerede konto? <TextLink href="/login">Logg inn</TextLink>
          </p>
          {guestDays !== null && <GuestEntry days={guestDays} variant="link" />}
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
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
          autoComplete="new-password"
          hint={PASSWORD_RULE}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <FormError message={error?.message ?? null}>
          {error?.accountExists && (
            <p className="text-[var(--text-secondary)]">
              <TextLink href="/login">Logg inn</TextLink> eller{" "}
              <TextLink href="/reset-password">få nytt passord</TextLink>
            </p>
          )}
        </FormError>
        <SubmitButton pending={pending}>{pending ? "Registrerer..." : "Registrer deg"}</SubmitButton>
      </form>
    </AuthCard>
  );
}
