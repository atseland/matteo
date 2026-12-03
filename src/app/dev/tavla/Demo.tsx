"use client";

import { useState } from "react";
import { Canvas } from "@/components/canvas";
import { EXAMPLES } from "@/components/canvas/examples";
import { MathText } from "@/components/math/Math";

/** One example beside a few words of the conversation. Answers go nowhere: the page only shows what would be sent. */
export function Demo({ id }: { id: string }) {
  const example = EXAMPLES.find((x) => x.id === id)!;
  const [sent, setSent] = useState<string | null>(null);
  const [lit, setLit] = useState(false);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Canvas view={example.view} highlights={lit && example.highlight ? [example.highlight] : undefined} onGapSubmit={(gap, answer) => setSent(`${gap}: ${answer}`)} />
      <aside className="flex flex-col gap-3 text-[0.95rem]" aria-label="Samtalen">
        <p className="m-0 self-end rounded-2xl bg-[var(--user-bubble)] px-4 py-2">
          <MathText text={example.student} />
        </p>
        <p className="m-0">
          <MathText text={example.tutor} />
        </p>
        {example.highlight && (
          <button type="button" aria-pressed={lit} onClick={() => setLit((v) => !v)} className="min-h-11 self-start rounded-full border border-[var(--border-hover)] px-4 text-sm">
            {lit ? "Slå av uthevingen" : "Uthev noe på tavla"}
          </button>
        )}
        <p className="m-0 text-sm text-[var(--text-secondary)]" role="status">
          {sent ? `Ville sendt – ${sent}` : ""}
        </p>
      </aside>
    </div>
  );
}
