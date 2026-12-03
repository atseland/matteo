import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/brand/Logo";

export const metadata = { title: "Fant ikke siden · Matteo" };

/** 404 for addresses that don't exist, in the app's own look: the mark is a line with a hole in it, after all. */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--paper)] px-4 py-8 sm:px-6">
      <Link href="/" className="self-start rounded-lg" aria-label="Matteo, til forsiden">
        <Wordmark />
      </Link>
      <main className="flex flex-1 items-center justify-center py-10">
        <div className="flex w-full max-w-[30rem] flex-col items-start gap-4">
          <LogoMark size={72} strokeWidth={2.2} />
          <p className="font-medium text-[var(--text-secondary)]">404</p>
          <h1 className="text-[2rem] font-semibold leading-tight tracking-tight">Her er det et hull</h1>
          <p className="text-[1.0625rem] text-[var(--text-secondary)]">
            Siden finnes ikke, eller den er flyttet. Sjekk at lenken er riktig, eller gå tilbake til samtalene dine.
          </p>
          <Link
            href="/chat"
            className="mt-2 inline-flex min-h-[3.25rem] items-center rounded-full bg-[var(--accent)] px-6 text-[1.0625rem] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
          >
            Gå til chatten
          </Link>
        </div>
      </main>
    </div>
  );
}
