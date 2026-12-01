"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.email({
      email: String(formData.get("email")),
      password: String(formData.get("password")),
    });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    router.replace("/chat");
    router.refresh();
  }

  return (
    <AuthCard
      title="Logg inn"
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
      <form action={handleSubmit} className="space-y-4">
        <Field label="E-post" name="email" type="email" autoComplete="email" required />
        <Field
          label="Passord"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <FormError message={error} />
        <SubmitButton pending={pending}>{pending ? "Logger inn..." : "Logg inn"}</SubmitButton>
      </form>
    </AuthCard>
  );
}
