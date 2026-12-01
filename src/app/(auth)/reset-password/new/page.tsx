"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthCard, Field, FormError, SubmitButton, TextLink } from "@/components/auth/AuthCard";
import { authClient, authErrorMessage } from "@/lib/auth-client";

function NewPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token");
  const linkError = params.get("error");
  const [error, setError] = useState<string | null>(
    linkError || !token ? "Lenken er ugyldig eller utløpt. Be om en ny." : null
  );
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    if (!token) return;
    setPending(true);
    setError(null);
    const { error } = await authClient.resetPassword({
      token,
      newPassword: String(formData.get("password")),
    });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    router.replace("/login");
  }

  return (
    <form action={handleSubmit} className="space-y-4">
      <Field
        label="Nytt passord"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        required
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
  return (
    <AuthCard
      title="Velg nytt passord"
      footer={<TextLink href="/reset-password">Be om en ny lenke</TextLink>}
    >
      <Suspense>
        <NewPasswordForm />
      </Suspense>
    </AuthCard>
  );
}
