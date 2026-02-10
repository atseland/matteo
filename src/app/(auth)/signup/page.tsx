"use client";

import { useState } from "react";
import Link from "next/link";
import { signup } from "../actions";

export default function SignupPage() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [emailSent, setEmailSent] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const result = await signup(formData);
    if (result?.error) {
      setError(result.error);
      setPending(false);
    } else if (result?.success) {
      setEmailSent(true);
      setPending(false);
    }
  }

  if (emailSent) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="w-full max-w-sm space-y-4 px-4 py-8 sm:p-8 text-center">
          <h1 className="text-2xl font-bold">Sjekk e-posten din</h1>
          <p className="text-gray-600">
            Vi har sendt deg en bekreftelseslenke. Klikk på lenken i e-posten
            for å aktivere kontoen din.
          </p>
          <p className="text-sm text-gray-500">
            Sjekk søppelpost-mappen hvis du ikke finner e-posten.
          </p>
          <Link href="/login" className="inline-block text-blue-600 hover:underline text-sm">
            Tilbake til innlogging
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 px-4 py-8 sm:p-8">
        <h1 className="text-2xl font-bold">Registrer deg</h1>

        <form action={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium">
              E-post
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              className="mt-1 w-full rounded border px-3 py-2"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium">
              Passord
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              className="mt-1 w-full rounded border px-3 py-2"
            />
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded bg-blue-600 py-2 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {pending ? "Registrerer..." : "Registrer deg"}
          </button>
        </form>

        <p className="text-center text-sm text-gray-600">
          Har du allerede konto?{" "}
          <Link href="/login" className="text-blue-600 hover:underline">
            Logg inn
          </Link>
        </p>
      </div>
    </div>
  );
}
