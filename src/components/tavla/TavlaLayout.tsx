"use client";

import { Children, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { prefersLessMotion } from "@/lib/client/display";
import { ConversationHiddenContext, ConversationRegionContext } from "./chat";
import { BoardDockContext } from "./dock";
import "./tavla.css";

/** From here the board and the conversation stand side by side (the same width as in tavla.css). */
export const SIDE_BY_SIDE = "(min-width: 1024px)";

const subscribeWidth = (onChange: () => void) => {
  const query = window.matchMedia?.(SIDE_BY_SIDE);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};

/** A phone's layout: the board on top, in one column. */
function useOneColumn(): boolean {
  return useSyncExternalStore(
    subscribeWidth,
    () => window.matchMedia?.(SIDE_BY_SIDE).matches === false,
    () => false
  );
}

/**
 * The conversation with the board v2. On a laptop the board is the main area on the left and the conversation a
 * column on the right. On a phone the board has the screen, with the captions of the step being played under it
 * (`caption`) and the input at the bottom; the conversation is its history, behind «Samtalen». Until the board has
 * something on it, or with the board folded away, the conversation looks as it always did.
 *
 * The children are the conversation's column as the chat page lays it out: the first is the list of messages, the
 * last the input, and what stands between them (an error) is always in view. Their parents are the same in every
 * layout and nothing here remounts them: the draft, the focus and the scroll stay.
 */
export function TavlaLayout({
  board,
  empty,
  caption,
  count = 0,
  more,
  sending = false,
  awaitsReading = false,
  children,
}: {
  board: ReactNode;
  empty: boolean;
  /** What a phone shows under the board in place of the conversation. */
  caption?: ReactNode;
  /** How many messages the history holds, and whether there are older ones still. */
  count?: number;
  more?: boolean;
  /** The student's message is on its way: the history closes, so the answer is seen on the board. */
  sending?: boolean;
  /** The board asks the student to approve the reading of a photo. */
  awaitsReading?: boolean;
  children: ReactNode;
}) {
  const parts = Children.toArray(children);
  const input = parts.at(-1);
  const [list, ...between] = parts.slice(0, -1);
  const narrow = useOneColumn();
  // On a phone the board can be folded away to give the conversation the screen.
  const [folded, setFolded] = useState(false);
  const [opened, setOpened] = useState(false);
  // The history is closed until the student opens it, and closes when they send something or the board is cleared.
  const [was, setWas] = useState({ sending, empty });
  if (was.sending !== sending || was.empty !== empty) {
    setWas({ sending, empty });
    if ((sending && !was.sending) || empty) setOpened(false);
  }
  const withCaption = narrow && !empty && Boolean(caption);
  const historyOpen = withCaption && !folded && opened;
  const captions = withCaption && !folded && !opened;

  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const logId = useId();

  // The approval stands on the board: where the board is out of sight on a phone, the history offers the way to it.
  const toReading = narrow && !empty && awaitsReading && (folded || historyOpen);
  const section = useRef<HTMLElement>(null);
  const showReading = useRef(false);
  useEffect(() => {
    if (!showReading.current || folded || opened) return;
    showReading.current = false;
    // After the board has had a frame to be laid out again.
    requestAnimationFrame(() => {
      const review = section.current?.querySelector<HTMLElement>(".lerret-avlesning");
      review?.focus({ preventScroll: true });
      review?.scrollIntoView({ block: "nearest", behavior: prefersLessMotion() ? "instant" : "smooth" });
    });
  }, [folded, opened]);

  // «Neste» or an answer pressed while the history is open: back to the board it is about. (A native listener: the
  // controls come into the dock through a portal, so React's events don't pass here.)
  useEffect(() => {
    if (!dock || !historyOpen) return;
    const pressed = (e: Event) => {
      if ((e.target as Element).closest(".tavla2-styring button")) setOpened(false);
    };
    dock.addEventListener("click", pressed);
    return () => dock.removeEventListener("click", pressed);
  }, [dock, historyOpen]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!historyOpen || e.key !== "Escape" || e.defaultPrevented || (e.target as Element).closest("dialog")) return;
    setOpened(false);
    toggle.current?.focus();
  };

  return (
    <div
      className="tavla2"
      data-empty={empty || undefined}
      data-folded={folded || undefined}
      data-teksting={captions || undefined}
      data-historikk={historyOpen || undefined}
      onKeyDown={onKeyDown}
    >
      <section ref={section} className="tavla2-tavle" aria-label="Tavla">
        <div className="tavla2-topp">
          <h2 className="tavla2-tittel">{historyOpen ? "Samtalen" : "Tavla"}</h2>
          <div className="tavla2-valgene">
            {withCaption && !folded && (
              <button
                ref={toggle}
                data-focus-home=""
                type="button"
                className="tavla2-logg-knapp"
                aria-expanded={historyOpen}
                aria-controls={logId}
                onClick={() => setOpened((o) => !o)}
              >
                {historyOpen ? "Tilbake til tavla" : `Samtalen (${count}${more ? "+" : ""})`}
              </button>
            )}
            {!historyOpen && (
              <button type="button" className="tavla2-brett" aria-expanded={!folded} onClick={() => setFolded((f) => !f)}>
                {folded ? "Vis tavla" : "Skjul tavla"}
              </button>
            )}
          </div>
        </div>
        <BoardDockContext.Provider value={dock}>
          <div className="tavla2-innhold">{board}</div>
        </BoardDockContext.Provider>
        {/* Kept while the board is folded or the history open, so closing them doesn't read the caption out again. */}
        {withCaption && <div className="tavla2-tekst">{caption}</div>}
        {/* The pointing bar's own place, under what scrolls. */}
        <div ref={setDock} className="tavla2-dokk" />
      </section>
      <div className="tavla2-samtale">
        <div className="tavla2-meldinger">
          <div id={logId} className="tavla2-logg" hidden={captions}>
            <ConversationHiddenContext.Provider value={captions}>
              <ConversationRegionContext.Provider value="Samtalen">{list}</ConversationRegionContext.Provider>
            </ConversationHiddenContext.Provider>
          </div>
          {toReading && (
            <div className="tavla2-til-avlesning">
              <button
                type="button"
                className="tavla2-knapp tavla2-neste"
                onClick={() => {
                  showReading.current = true;
                  setFolded(false);
                  setOpened(false);
                }}
              >
                Kontroller avlesningen
              </button>
            </div>
          )}
          {between}
        </div>
        <div className="tavla2-input">{input}</div>
      </div>
    </div>
  );
}
