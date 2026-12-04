"use client";

import { useEffect, useState } from "react";
import { Canvas } from "@/components/canvas";
import { EXAMPLES } from "@/components/canvas/examples";
import { PhraseText, Pointing, type PointSelection } from "@/components/canvas/pointing";
import { readScene } from "@/components/canvas/pointing/hit";
import { pointTree } from "@/lib/board/pointing/tree";
import { MathText } from "@/components/math/Math";
import { DemoGraph } from "./DemoGraph";

/** One example beside a few words of the conversation. Answers go nowhere: the page only shows what would be sent. */
export function Demo({ id }: { id: string }) {
  const example = EXAMPLES.find((x) => x.id === id)!;
  const [sent, setSent] = useState<string | null>(null);
  const [lit, setLit] = useState(false);
  const [pointed, setPointed] = useState<PointSelection | null>(null);
  const point = (selection: PointSelection | null) => {
    setPointed(selection);
    (window as unknown as { __points?: unknown[] }).__points?.push(selection);
  };
  // For measuring the hit rate: where everything is on the screen, and its tree (scripts run in the page).
  useEffect(() => {
    const tree = pointTree(example.view);
    (window as unknown as { __peking?: unknown }).__peking = {
      tree,
      scene: () => {
        const stage = document.querySelector(".peking-scene")!;
        return readScene(stage, tree, stage.getBoundingClientRect());
      },
    };
  }, [example]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Pointing view={example.view} version={1} stepId="00000000-0000-4000-8000-000000000001" onPoint={point}>
        <Canvas
          view={example.view}
          highlights={lit && example.highlight ? [example.highlight] : undefined}
          onGapActivate={(gap) => setSent(`svar på luka ${gap} i chatten`)}
          renderGraph={(field) => <DemoGraph field={field} />}
        />
      </Pointing>
      <aside className="flex min-w-0 flex-col gap-3 text-[0.95rem]" aria-label="Samtalen">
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
        {pointed && (
          <div data-testid="peking-sendt" className="flex min-w-0 flex-col gap-1">
            <p className="lerret-farger m-0 self-end rounded-2xl bg-[var(--user-bubble)] px-4 py-2 text-sm">
              Peker på <PhraseText phrase={pointed.phrase} />
            </p>
            <pre className="m-0 text-xs break-all whitespace-pre-wrap text-[var(--text-secondary)]">{JSON.stringify(pointed.pointing)}</pre>
          </div>
        )}
      </aside>
    </div>
  );
}
