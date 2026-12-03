"use client";

import { useCallback, useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Canvas, type GraphField } from "@/components/canvas";
import { BoardSentence } from "@/components/canvas/BoardTex";
import { useReadingReview } from "./useReadingReview";
import { gapPreview } from "@/components/canvas/gap-preview";
import { Pointing, type PointSelection } from "@/components/canvas/pointing";
import { BoardGraph } from "./BoardGraph";
import { BoardDockContext } from "./dock";
import { followScroller } from "./reveal";
import { prefersLessMotion } from "@/lib/client/display";
import type { Player } from "./usePlayer";
import { PRACTICE_LABELS, type PracticeChoice } from "@/lib/ui-types";

/** After a finished task: a task like it (or a step harder), made by code, or «Ferdig» to leave it be. */
export type PracticeControls = { options: readonly PracticeChoice[]; onChoose: (choice: PracticeChoice) => void; onDone: () => void };

const ignore = () => {};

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
  conversationId,
  onPoint,
  pointReset,
  onReadingConfirm,
  practice = null,
  valgOpen = true,
}: {
  player: Player;
  /** An answer is being written: gaps and buttons wait. */
  busy: boolean;
  /** Null when nothing can be sent (no AI account, the demo used up). `key`: the instance of the gap answered in. */
  onGapAnswer: ((gap: string, answer: string, key: string) => void) | null;
  onChoose: ((choice: string, version: number) => void) | null;
  /** The button the student pressed, by the step it belongs to, until the answer comes. */
  chosen: { version: number; option: string } | null;
  /** Why the last answer in a gap wasn't taken, in calm words. */
  notice: string | null;
  /** Free pointing: what the student points at (null: let go), for their next question; null when nothing can be asked. */
  conversationId: string;
  onPoint: ((selection: PointSelection | null) => void) | null;
  /** Changed when a pointing was sent with a question: it is let go on the board. */
  pointReset: number;
  /** The student approves the reading of a photo, as corrected; null when nothing can be sent. */
  onReadingConfirm: ((field: string, reading: string, lines: string[], changed: boolean) => void) | null;
  /** «Prøv en lignende» after the task was finished; null when it isn't offered (or the board is still playing). */
  practice?: PracticeControls | null;
  /** Whether the last step's answer buttons still wait for an answer (false once the student answered past them). */
  valgOpen?: boolean;
}) {
  const { snap, stage, next } = player;
  const dock = useContext(BoardDockContext);
  const names = snap.view.legend.map((l) => l.name);
  const submit = useCallback(
    (gap: string, answer: string) => {
      // What can't be read isn't sent: the gap already says so, calmly.
      if (gapPreview(answer, names) === null) return;
      // The answer names the gap as drawn: the instance on its line, never whatever has that id later.
      const line = snap.view.fields.flatMap((f) => ("lines" in f ? f.lines : [])).find((l) => l.gap === gap);
      if (line?.gapKey) onGapAnswer?.(gap, answer, line.gapKey);
    },
    [onGapAnswer, names, snap.view]
  );
  // The reading of a photo waits for the student: the lines as the student has them stand on the board, unchecked.
  const reading = useReadingReview(snap.view, busy, onReadingConfirm);
  const canvas = (
    <Canvas
      view={reading.view}
      highlights={snap.highlights}
      onGapSubmit={onGapAnswer ? submit : undefined}
      gapBusy={busy}
      renderGraph={renderGraph}
      reading={reading.review}
      label="Tavla"
    />
  );
  const upcoming = snap.paused ? snap.pending[0]?.overskrift : undefined;
  const picked = chosen && snap.valg && chosen.version === snap.valg.version ? chosen.option : null;

  // Each step comes into view as it is shown, while the student is where the board is being written; once they scroll
  // away on purpose it leaves them be, until they scroll back to the end or ask something new.
  const follow = useRef<ReturnType<typeof followScroller> | null>(null);
  useEffect(() => {
    const box = stage.current?.closest<HTMLElement>(".tavla2-innhold");
    if (!box) return;
    follow.current = followScroller(box);
    return () => follow.current?.stop();
  }, [stage]);
  useEffect(() => {
    if (busy) follow.current?.reset();
  }, [busy]);
  useEffect(() => {
    const target = snap.reveal?.target;
    const root = stage.current;
    if (!target || !root || follow.current?.live() === false) return;
    // After the entrances and the marks' measuring have had a frame.
    const frame = requestAnimationFrame(() => {
      const el = target.startsWith("gap:")
        ? root.querySelector(`[data-gap="${CSS.escape(target.slice(4))}"]`)
        : (root.querySelector(`[data-t="${CSS.escape(target)}"]`) ?? root.querySelector(`[data-obj="${CSS.escape(target)}"]`));
      el?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: prefersLessMotion() ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [snap.reveal, stage]);

  // After «Neste» the focus goes to the new sub-goal (the button it was on is gone).
  const heading = useRef<HTMLParagraphElement>(null);
  const toHeading = useRef(false);
  useEffect(() => {
    if (!toHeading.current || snap.paused) return;
    const target = heading.current ?? stage.current;
    target?.focus({ preventScroll: false });
    // A target not shown yet can't take the focus: it is tried again as the sub-goal's next part is drawn.
    if (target && document.activeElement === target) toHeading.current = false;
  }, [snap.played, snap.paused, snap.heading, stage]);
  const valg = valgOpen ? snap.valg : null;
  const controls = (snap.paused || valg || notice || practice) && (

        <div className="tavla2-styring">
          {notice && (
            <p className="tavla2-melding" role="status">
              {notice}
            </p>
          )}
          {valg && onChoose && (
            <div role="group" aria-label="Svarvalg" className="tavla2-valg">
              {valg.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="tavla2-knapp"
                  aria-pressed={picked === option}
                  disabled={busy || picked !== null}
                  onClick={() => onChoose(option, valg.version)}
                >
                  {/* As the tutor writes it: words, and maths in $…$ typeset. */}
                  <BoardSentence text={option} />
                </button>
              ))}
            </div>
          )}
          {practice && !snap.paused && (
            <div role="group" aria-label="Øv mer" className="tavla2-valg">
              {practice.options.map((choice, i) => (
                <button
                  key={choice}
                  type="button"
                  className={`tavla2-knapp${i === 0 ? " tavla2-neste" : ""}`}
                  disabled={busy}
                  onClick={() => practice.onChoose(choice)}
                >
                  {PRACTICE_LABELS[choice]}
                </button>
              ))}
              <button
                type="button"
                className="tavla2-knapp"
                disabled={busy}
                onClick={() => {
                  practice.onDone();
                  // The buttons go; the focus goes to what is in sight. On a phone with the board folded away, that is
                  // «Vis tavla» (hidden by desktop CSS once the page has grown, folded or not); otherwise the board
                  // (its sub-goal, or the board itself), once a frame has shown it again (pressing here closes an
                  // open conversation, which hides the board until then).
                  const layout = stage.current?.closest(".tavla2");
                  const unfold = layout?.hasAttribute("data-folded") ? layout.querySelector<HTMLElement>(".tavla2-brett") : null;
                  if (unfold && unfold.checkVisibility?.() !== false) return unfold.focus();
                  requestAnimationFrame(() => (heading.current ?? stage.current)?.focus({ preventScroll: true }));
                }}
              >
                Ferdig
              </button>
            </div>
          )}
          {snap.paused && (
            <button
              type="button"
              className="tavla2-knapp tavla2-neste"
              onClick={() => {
                toHeading.current = true;
                next();
              }}
            >
              Neste
              {upcoming && <span className="tavla2-neste-hva">: {upcoming}</span>}
            </button>
          )}
        </div>
  );
  return (
    <div className="tavla2-flate">
      {/* Kept in the page, so what it says is read out when it changes. */}
      <p className="sr-only" role="status" aria-live="polite">
        {snap.announce}
      </p>
      {snap.heading && (
        <p ref={heading} tabIndex={-1} className="tavla2-delmaal">
          <span className="sr-only">Delmål: </span>
          {snap.heading}
        </p>
      )}
      <div ref={stage} tabIndex={-1} className="tavla2-scene" data-version={snap.played}>
        {snap.stepId && snap.played > 0 ? (
          // Free pointing over the whole canvas: what is pointed at names this board's step (its version and id), and
          // the server finds it again in the student's own stored board.
          <Pointing
            key={conversationId}
            view={snap.view}
            version={snap.played}
            stepId={snap.stepId}
            onPoint={onPoint ?? ignore}
            disabled={!onPoint}
            resetKey={pointReset}
            dock={dock}
          >
            {canvas}
          </Pointing>
        ) : (
          canvas
        )}
      </div>
      {/* Under what scrolls the board (the layout's dock), so the buttons never lie over a line of it. */}
      {controls && (dock ? createPortal(controls, dock) : dock === undefined ? controls : null)}
    </div>
  );
}
