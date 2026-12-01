"use client";

import { useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";

export default function ResetPasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const { error } = await authClient.requestPasswordReset({
      email: String(formData.get("email")),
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
        subtitle="Hvis det finnes en konto for adressen, har vi sendt en lenke for å velge nytt passord."
        footer={<TextLink href="/login">Tilbake til innlogging</TextLink>}
      >
        {null}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Tilbakestill passord"
      subtitle="Skriv inn e-postadressen din, så sender vi deg en lenke for å velge nytt passord."
      footer={<TextLink href="/login">Tilbake til innlogging</TextLink>}
    >
      <form action={handleSubmit} className="space-y-4">
        <Field label="E-post" name="email" type="email" autoComplete="email" required />
        <FormError message={error} />
        <SubmitButton pending={pending}>{pending ? "Sender..." : "Send lenke"}</SubmitButton>
      </form>
    </AuthCard>
  );
}
