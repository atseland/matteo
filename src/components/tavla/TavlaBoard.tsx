"use client";

import { useCallback, type ComponentType, type RefObject } from "react";
import { Canvas, type GraphField } from "@/components/canvas";
import { gapPreview } from "@/components/canvas/gap-preview";
import { BoardGraph } from "./BoardGraph";
import type { Player } from "./usePlayer";

/**
 * Where free pointing (built separately) hooks in: a layer drawn over the canvas, given the stage it covers and the
 * board's version, which the server resolves a pointer against. It calls its own `onPoint(selection)`.
 */
export type PointLayer = ComponentType<{ stage: RefObject<HTMLDivElement | null>; version: number }>;

const renderGraph = (field: GraphField) => <BoardGraph field={field} />;

/**
 * The board v2 as the student uses it: the canvas the player draws on, the sub-goal it works on, «Neste» when it
 * stops before the next one, and the answer buttons of the last step. An answer in a gap goes to the server (code
 * checks it with the CAS); a pressed button is sent as the student's answer.
 */
export function TavlaBoard({
  player,
  busy,
  onGapAnswer,
  onChoose,
  chosen,
  notice,
  pointLayer: Pointing,
}: {
  player: Player;
  /** An answer is being written: gaps and buttons wait. */
  busy: boolean;
  /** Null when nothing can be sent (no AI account, the demo used up). */
  onGapAnswer: ((gap: string, answer: string) => void) | null;
  onChoose: ((choice: string) => void) | null;
  /** The button the student pressed, until the answer comes. */
  chosen: string | null;
  /** Why the last answer in a gap wasn't taken, in calm words. */
  notice: string | null;
  pointLayer?: PointLayer;
}) {
  const { snap, stage, next } = player;
  const names = snap.view.legend.map((l) => l.name);
  const submit = useCallback(
    (gap: string, answer: string) => {
      // What can't be read isn't sent: the gap already says so, calmly.
      if (gapPreview(answer, names) === null) return;
      onGapAnswer?.(gap, answer);
    },
    [onGapAnswer, names]
  );
  const upcoming = snap.paused ? snap.pending[0]?.overskrift : undefined;
  return (
    <div className="tavla2-flate">
      {snap.heading && (
        <p className="tavla2-delmaal">
          <span className="sr-only">Delmål: </span>
          {snap.heading}
        </p>
      )}
      <div ref={stage} className="tavla2-scene" data-version={snap.played}>
        <Canvas view={snap.view} highlights={snap.highlights} onGapSubmit={onGapAnswer ? submit : undefined} gapBusy={busy} renderGraph={renderGraph} label="Tavla" />
        {Pointing && <Pointing stage={stage} version={snap.played} />}
      </div>
      {(snap.paused || snap.valg || notice) && (
        <div className="tavla2-styring">
          {notice && (
            <p className="tavla2-melding" role="status">
              {notice}
            </p>
          )}
          {snap.valg && onChoose && (
            <div role="group" aria-label="Svarvalg" className="tavla2-valg">
              {snap.valg.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="tavla2-knapp"
                  aria-pressed={chosen === option}
                  disabled={busy || chosen !== null}
                  onClick={() => onChoose(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          {snap.paused && (
            <button type="button" className="tavla2-knapp tavla2-neste" onClick={next}>
              Neste
              {upcoming && <span className="tavla2-neste-hva">: {upcoming}</span>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
