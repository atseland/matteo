"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Image from "next/image";
import { useContext, useId, useMemo, useRef, useState } from "react";
import { BoardSentence, BoardTex } from "@/components/canvas/BoardTex";
import { PhraseText } from "@/components/canvas/pointing";
import { gapPreview } from "@/components/canvas/gap-preview";
import { stepsOf, TavlaChatContext, type TavlaChat } from "@/components/tavla/chat";
import { chunksOf, shownChunks, type Chunk } from "@/components/tavla/timeline";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { MessageSource } from "@/lib/repo/conversations";
import type { Figure, Video } from "@/lib/ui-types";
import { MarkdownRenderer, RoleColoursContext } from "./MarkdownRenderer";
import { AnswerIdContext } from "./pointing";
import { PointerChip } from "./PointerChip";
import { shortSources, SourceReferences } from "./SourceReferences";

/** What a message holds, taken out of its parts. */
export function contentOf(message: ChatUIMessage) {
  const figures = new Map<string, Figure>();
  const videos = new Map<string, Video>();
  for (const p of message.parts) {
    if (p.type === "data-figure") figures.set(p.data.id, p.data);
    if (p.type === "data-video") videos.set(p.data.id, p.data);
  }
  return {
    text: message.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
    sources: message.parts.find((p) => p.type === "data-sources")?.data ?? [],
    model: message.parts.find((p) => p.type === "data-model")?.data,
    figures,
    videos,
  };
}

/** `compact`: the student's own message as it stands over the captions on a phone, small and cut after two lines. */
export function MessageBubble({ message, compact }: { message: ChatUIMessage; compact?: boolean }) {
  const tavla = useContext(TavlaChatContext);
  const { text, sources, model, figures, videos } = contentOf(message);
  const imageId = message.parts.find((p) => p.type === "data-image")?.data;
  const casCalls = message.parts.find((p) => p.type === "data-cas")?.data ?? 0;
  const pointer = message.parts.find((p) => p.type === "data-pointer")?.data;
  const gap = message.parts.find((p) => p.type === "data-luke")?.data;
  const boardPointing = message.parts.find((p) => p.type === "data-peking")?.data;

  if (message.role === "user") {
    return (
      <div className={compact ? "flex min-w-0" : "flex justify-end animate-fade-in"}>
        <div
          className={
            compact
              ? "flex min-w-0 max-w-full items-center gap-2 rounded-2xl bg-[var(--user-bubble)] px-3 py-1.5 text-[0.9375rem]"
              : "max-w-[88%] rounded-[20px_20px_6px_20px] bg-[var(--user-bubble)] px-4 py-2.5 sm:max-w-[80%] sm:px-[18px] sm:py-3"
          }
        >
          {imageId && <UploadedImage src={`/api/images/${imageId}`} small={compact} />}
          <div className="min-w-0">
            {pointer && pointer.target !== "tavle2" && <PointerChip pointer={pointer} />}
            {boardPointing && (
              <p className={`lerret-farger m-0 text-[0.9375rem] text-[var(--text-secondary)] ${compact ? "truncate" : "mb-1"}`}>
                Peker på <PhraseText phrase={boardPointing.phrase} />
              </p>
            )}
            {gap ? (
              <GapAnswer answer={gap} />
            ) : text && (
              <p className={`whitespace-pre-wrap text-[var(--text-primary)]${compact ? " line-clamp-2 [overflow-wrap:anywhere]" : ""}`}>
                <span className="sr-only">Du: </span>
                {/* Beside the board v2 an answer button's $…$ (what the student pressed) is typeset, as it was shown. */}
                {tavla ? <BoardSentence text={text} /> : text}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (tavla) {
    // The board v2: the sentences come as the board shows their steps.
    return <BoardAnswer message={message} text={text} tavla={tavla} figures={figures} videos={videos} sources={sources} model={model} />;
  }
  if (!text) return null;
  return (
    // An answer just streamed in has the page's own id until the stored copy replaces it.
    <AnswerIdContext.Provider value={STORED_ID.test(message.id) ? message.id : null}>
      <Answer text={text} figures={figures} videos={videos} sources={sources} model={model} casCalls={casCalls} />
    </AnswerIdContext.Provider>
  );
}

const STORED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The tutor's answer: no bubble, the full width of the column. It ends with «Din tur» (what the student does next),
 * when there is something to do, and a footer that says the calculations were checked and where the text comes from.
 */
function Answer({
  text,
  figures,
  videos,
  sources,
  model,
  casCalls,
}: {
  text: string;
  figures: Map<string, Figure>;
  videos: Map<string, Video>;
  sources: MessageSource[];
  model?: string | null;
  casCalls: number;
}) {
  const tutor = useTutorName();
  const hasSources = shortSources(sources).length > 0;
  return (
    // The model is for the developer (devtools, tooltip); the student doesn't need to know it.
    <article
      aria-label={`Svar fra ${tutor}`}
      className="flex min-w-0 max-w-full flex-col gap-4 animate-fade-in"
      data-model={model || undefined}
    >
      <div className="min-w-0">
        <MarkdownRenderer content={text} figures={figures} videos={videos} pointable yourTurn />
      </div>
      {(casCalls > 0 || hasSources) && (
        <footer className="flex flex-col gap-2.5 border-t border-[var(--border)] pt-4">
          {casCalls > 0 && <CasCheck model={model} />}
          <SourceReferences sources={sources} />
        </footer>
      )}
    </article>
  );
}

/** The student's answer in a gap, as maths: the board shows where it went and what the CAS found. */
function GapAnswer({ answer }: { answer: { answer: string; latex?: string } }) {
  const latex = useMemo(() => ("latex" in answer && answer.latex ? answer.latex : gapPreview(answer.answer)), [answer]);
  return (
    <p className="text-[var(--text-primary)]">
      <span className="sr-only">Du: </span>
      Svar i luka: {latex ? <BoardTex latex={latex} display={false} from="code" /> : <span>(kan ikke vises)</span>}
    </p>
  );
}

/** An answer's text cut by the board steps its sentences go with. */
export const answerChunks = (message: ChatUIMessage, text: string) =>
  chunksOf(text, message.parts.find((p) => p.type === "data-setninger")?.data ?? []);

/** Pieces of an answer beside the board v2, the maths in each in the colours of its own step's roles. */
export function BoardSentences({
  message,
  chunks,
  tavla,
  figures,
  videos,
}: {
  message: ChatUIMessage;
  chunks: readonly Chunk[];
  tavla: TavlaChat;
  figures: Map<string, Figure>;
  videos: Map<string, Video>;
}) {
  const steps = stepsOf(message, tavla);
  const colours = (version: number | null) =>
    new Map((steps.find((s) => s.version === version)?.colours ?? []).map((c) => [c.math.trim(), c.slot] as const));
  return chunks.map((chunk) => (
    // Keyed by its step, so a screen reader hears only what is new.
    <div key={chunk.version ?? "intro"} data-sentence="">
      <RoleColoursContext.Provider value={colours(chunk.version)}>
        <MarkdownRenderer content={chunk.text} figures={figures} videos={videos} />
      </RoleColoursContext.Provider>
    </div>
  ));
}

/**
 * The tutor's answer beside the board v2: short sentences that go with the board, each coming as its step is shown, the
 * maths in each in the colours of its own step's roles. No CAS line (the board's ✓ says it), and the sources as one
 * quiet line under the newest answer only. Nothing to point at here: the board is where the maths is.
 */
function BoardAnswer({
  message,
  text,
  tavla,
  figures,
  videos,
  sources,
  model,
}: {
  message: ChatUIMessage;
  text: string;
  tavla: TavlaChat;
  figures: Map<string, Figure>;
  videos: Map<string, Video>;
  sources: MessageSource[];
  model?: string | null;
}) {
  const tutor = useTutorName();
  const chunks = shownChunks(answerChunks(message, text), tavla.played);
  const count = message.id === tavla.latestId ? shortSources(sources).length : 0;
  if (!chunks.some((c) => c.text.trim())) return null;
  return (
    <article aria-label={`Svar fra ${tutor}`} className="flex min-w-0 max-w-full flex-col gap-3 animate-fade-in" data-model={model || undefined}>
      <div className="rollefarger flex min-w-0 flex-col gap-3" aria-live="polite">
        <BoardSentences message={message} chunks={chunks} tavla={tavla} figures={figures} videos={videos} />
      </div>
      {count > 0 && (
        <details className="text-[0.9375rem] text-[var(--text-secondary)]">
          <summary className="min-h-11 cursor-pointer content-center">Kilder ({count})</summary>
          <div className="pt-2">
            <SourceReferences sources={sources} />
          </div>
        </details>
      )}
    </article>
  );
}

/** That the tutor checked its calculations with the CAS, in words a student understands, with what CAS is on demand. */
function CasCheck({ model }: { model?: string | null }) {
  const tutor = useTutorName();
  const [open, setOpen] = useState(false);
  const explanation = useId();
  return (
    <div className="text-[0.9375rem]">
      <div className="flex flex-wrap items-center gap-x-2.5">
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="shrink-0">
          <circle cx="11" cy="11" r="11" fill="var(--accent)" />
          <path d="M6.5 11.5l3 3 6-6.5" fill="none" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="font-medium" title={model ? `Modell: ${model}` : undefined}>
          Utregningene er sjekket med CAS
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={explanation}
          onClick={() => setOpen((o) => !o)}
          className="min-h-11 rounded-md px-2 font-medium text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
        >
          {open ? "Skjul" : "Hva er det?"}
        </button>
      </div>
      <p id={explanation} hidden={!open} className="mt-1 max-w-[64ch] rounded-xl bg-[var(--surface-secondary)] px-4 py-3 leading-relaxed">
        CAS er et dataprogram som regner eksakt, slik som CAS i GeoGebra. {tutor} brukte det til å kontrollregne
        tallene og uttrykkene i dette svaret. Forklaringen kan likevel ha feil, så si fra hvis noe virker rart.
      </p>
    </div>
  );
}

/** The student's photo: small in the bubble, full size when tapped, so they can check that it is readable. */
function UploadedImage({ src, small }: { src: string; small?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className={small ? "block size-11 shrink-0 cursor-zoom-in overflow-hidden rounded-[8px] border border-[var(--border-hover)] bg-[var(--surface)]" : "mb-2 block cursor-zoom-in rounded-2xl"}
        aria-label="Vis bildet i full størrelse"
      >
        <Image
          src={src}
          alt="Opplastet bilde"
          width={480}
          height={480}
          unoptimized
          className={small ? "size-full object-contain" : "h-auto max-h-60 w-auto rounded-2xl"}
        />
      </button>
      <dialog
        ref={dialog}
        aria-label="Opplastet bilde"
        // A click on the backdrop (the dialog itself, outside the image) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
        className="m-auto max-h-none max-w-none bg-transparent p-0 backdrop:bg-black/80"
      >
        <div className="flex flex-col items-end gap-2 p-2">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="min-h-11 rounded-full bg-[var(--surface)] px-4 text-sm font-medium text-[var(--text-primary)]"
          >
            Lukk
          </button>
          <Image
            src={src}
            alt="Opplastet bilde"
            width={2000}
            height={2000}
            unoptimized
            className="h-auto max-h-[85dvh] w-auto max-w-[95vw] rounded-lg object-contain"
          />
        </div>
      </dialog>
    </>
  );
}
