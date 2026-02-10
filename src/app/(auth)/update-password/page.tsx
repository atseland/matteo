"use client";

import { useState } from "react";
import { updatePassword } from "../actions";

export default function UpdatePasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    const password = formData.get("password") as string;
    const confirm = formData.get("confirm") as string;

    if (password !== confirm) {
      setError("Passordene stemmer ikke overens.");
      return;
    }

    setPending(true);
    setError(null);
    const result = await updatePassword(formData);
    if (result?.error) {
      setError(result.error);
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 px-4 py-8 sm:p-8">
        <h1 className="text-2xl font-bold">Nytt passord</h1>
        <p className="text-sm text-gray-600">
          Velg et nytt passord for kontoen din.
        </p>

        <form action={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="password" className="block text-sm font-medium">
              Nytt passord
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

          <div>
            <label htmlFor="confirm" className="block text-sm font-medium">
              Bekreft passord
            </label>
            <input
              id="confirm"
              name="confirm"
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
            {pending ? "Oppdaterer..." : "Oppdater passord"}
          </button>
        </form>
      </div>
    </div>
  );
}
