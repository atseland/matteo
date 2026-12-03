import Link from "next/link";
import { notFound } from "next/navigation";
import { EXAMPLES } from "@/components/canvas/examples";
import { Demo } from "./Demo";

export const metadata = { title: "Lerretet (utvikling) · Matteo" };

/** The canvas of board v2 with example boards, to look at while developing it. A 404 in production. */
export default async function CanvasDemo({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { e } = await searchParams;
  const example = EXAMPLES.find((x) => x.id === e) ?? EXAMPLES[0];
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1320px] flex-col gap-4 px-3 py-4 sm:px-5">
      <nav className="flex flex-wrap gap-2" aria-label="Eksempler">
        {EXAMPLES.map((x) => (
          <Link
            key={x.id}
            href={`/dev/tavla?e=${x.id}`}
            aria-current={x.id === example.id ? "page" : undefined}
            className="flex min-h-11 items-center rounded-full border border-[var(--border-hover)] px-4 text-sm aria-[current=page]:bg-[var(--accent-light)] aria-[current=page]:text-[var(--accent-text)]"
          >
            {x.title}
          </Link>
        ))}
      </nav>
      <Demo key={example.id} id={example.id} />
    </main>
  );
}
