"use client";

import { BoardSentence } from "./BoardTex";
import { useCanvas } from "./context";

/**
 * Under a line or a field: the words of the marks and notes about it, in the flow so they cover nothing, and the marks
 * themselves in words for a screen reader (the mark layer is only drawn).
 */
export function Notes({ owner }: { owner: string }) {
  const { notes, descriptions } = useCanvas();
  const own = notes.get(owner) ?? [];
  const marks = descriptions.get(owner) ?? [];
  return (
    <>
      {own.map((note) => (
        <p key={note.id} className="lerret-lapp">
          <span data-note={note.id} data-note-for={note.target}>
            <BoardSentence text={note.text} />
          </span>
        </p>
      ))}
      {marks.length > 0 && <p className="sr-only">{marks.join(" ")}</p>}
    </>
  );
}
