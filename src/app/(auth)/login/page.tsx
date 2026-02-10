"use client";

import { useState } from "react";
import Link from "next/link";
import { login } from "../actions";

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const result = await login(formData);
    if (result?.error) {
      setError(result.error);
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 px-4 py-8 sm:p-8">
        <h1 className="text-2xl font-bold">Logg inn</h1>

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
            {pending ? "Logger inn..." : "Logg inn"}
          </button>
        </form>

        <div className="space-y-2 text-center text-sm text-gray-600">
          <p>
            Har du ikke konto?{" "}
            <Link href="/signup" className="text-blue-600 hover:underline">
              Registrer deg
            </Link>
          </p>
          <p>
            <Link
              href="/reset-password"
              className="text-blue-600 hover:underline"
            >
              Glemt passord?
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
