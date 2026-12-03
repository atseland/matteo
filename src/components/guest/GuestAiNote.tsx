import Link from "next/link";

/** In place of the AI connections on the settings page: a guest can't store credentials. */
export function GuestAiNote({ dailyLimit }: { dailyLimit: number }) {
  return (
    <section aria-labelledby="guest-ai-heading" className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-[15px] leading-relaxed text-[var(--accent-hover)]">
      <h2 id="guest-ai-heading" className="font-semibold">
        Som gjest bruker du demolæreren
      </h2>
      <p className="mt-1">
        Du får opptil {dailyLimit} svar om dagen. Vil du koble til din egen AI-konto, for eksempel ChatGPT, må du først
        lage en konto.
      </p>
      <Link
        href="/signup"
        className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[var(--accent-hover)] px-4 text-sm font-medium text-[var(--on-accent)] hover:opacity-90"
      >
        Lag en konto
      </Link>
    </section>
  );
}
