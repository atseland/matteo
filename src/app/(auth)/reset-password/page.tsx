"use client";

import { useState } from "react";
import Link from "next/link";
import { resetPassword } from "../actions";

export default function ResetPasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const result = await resetPassword(formData);
    setPending(false);
    if (result?.error) {
      setError(result.error);
    } else {
      setSent(true);
    }
  }

  if (sent) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="w-full max-w-sm space-y-4 px-4 py-8 text-center sm:p-8">
          <h1 className="text-2xl font-bold">Sjekk e-posten din</h1>
          <p className="text-gray-600">
            Vi har sendt deg en lenke for å tilbakestille passordet ditt.
          </p>
          <Link href="/login" className="text-sm text-blue-600 hover:underline">
            Tilbake til innlogging
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 px-4 py-8 sm:p-8">
        <h1 className="text-2xl font-bold">Tilbakestill passord</h1>
        <p className="text-sm text-gray-600">
          Skriv inn e-postadressen din, så sender vi deg en lenke for å
          tilbakestille passordet.
        </p>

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

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded bg-blue-600 py-2 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {pending ? "Sender..." : "Send tilbakestillingslenke"}
          </button>
        </form>

        <p className="text-center text-sm text-gray-600">
          <Link href="/login" className="text-blue-600 hover:underline">
            Tilbake til innlogging
          </Link>
        </p>
      </div>
    </div>
  );
}
