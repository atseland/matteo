"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";

export default function SignupPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const email = String(formData.get("email"));
    const { error } = await authClient.signUp.email({
      email,
      password: String(formData.get("password")),
      name: email.split("@")[0],
    });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    // New users connect an AI provider before their first chat.
    router.replace("/settings?welcome=1");
    router.refresh();
  }

  return (
    <AuthCard
      title="Registrer deg"
      subtitle="Mattelæreren bruker din egen AI-konto (ChatGPT, Gemini m.fl.). Du kobler den til etter at du har registrert deg."
      footer={
        <p>
          Har du allerede konto? <TextLink href="/login">Logg inn</TextLink>
        </p>
      }
    >
      <form action={handleSubmit} className="space-y-4">
        <Field label="E-post" name="email" type="email" autoComplete="email" required />
        <Field
          label="Passord"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <FormError message={error} />
        <SubmitButton pending={pending}>{pending ? "Registrerer..." : "Registrer deg"}</SubmitButton>
      </form>
    </AuthCard>
  );
}
