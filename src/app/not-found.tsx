import Link from "next/link";

export const metadata = { title: "Fant ikke siden · Mattelæreren" };

/** 404 for addresses that don't exist, in the app's own look. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--surface-secondary)] px-4 py-8">
      <div className="w-full max-w-sm text-center">
        <p className="mb-6 text-sm font-semibold tracking-tight text-[var(--text-primary)]">Mattelæreren</p>
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-input)] sm:p-8">
          <p className="text-sm font-medium text-[var(--text-tertiary)]">404</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">Fant ikke siden</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            Adressen finnes ikke, eller siden er flyttet. Sjekk at lenken er riktig.
          </p>
          <Link
            href="/chat"
            className="mt-6 flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--text-primary)] py-2.5 text-[15px] font-medium text-[var(--surface)] hover:opacity-90"
          >
            Gå til chatten
          </Link>
        </div>
      </div>
    </main>
  );
}
