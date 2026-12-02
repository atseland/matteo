"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Image from "next/image";
import { useRef } from "react";
import type { ChatUIMessage } from "@/lib/chat-types";
import type { Figure, Video } from "@/lib/ui-types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { PointerChip } from "./PointerChip";
import { SourceReferences } from "./SourceReferences";

export function MessageBubble({ message }: { message: ChatUIMessage }) {
  const text = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("");
  const imageId = message.parts.find((p) => p.type === "data-image")?.data;
  const sources = message.parts.find((p) => p.type === "data-sources")?.data ?? [];
  const model = message.parts.find((p) => p.type === "data-model")?.data;
  const casCalls = message.parts.find((p) => p.type === "data-cas")?.data ?? 0;
  const pointer = message.parts.find((p) => p.type === "data-pointer")?.data;
  const figures = new Map<string, Figure>();
  const videos = new Map<string, Video>();
  for (const p of message.parts) {
    if (p.type === "data-figure") figures.set(p.data.id, p.data);
    if (p.type === "data-video") videos.set(p.data.id, p.data);
  }

  if (message.role === "user") {
    return (
      <div className="flex justify-end animate-fade-in">
        <div className="max-w-[85%] rounded-3xl bg-[var(--surface-secondary)] px-5 py-3 sm:max-w-[70%]">
          {imageId && <UploadedImage src={`/api/images/${imageId}`} />}
          {pointer && <PointerChip pointer={pointer} />}
          {text && (
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-[var(--text-primary)]">
              {text}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (!text) return null;

  return (
    // The model is for the developer (devtools, tooltip); the student doesn't need to know it.
    <div className="flex justify-start animate-fade-in" data-model={model || undefined}>
      <div className="min-w-0 max-w-full py-1">
        <MarkdownRenderer content={text} figures={figures} videos={videos} pointable />
        <SourceReferences sources={sources} />
        {casCalls > 0 && <CasCheck model={model} />}
      </div>
    </div>
  );
}

/** That the tutor checked its calculations with the CAS, in words a student understands, with what CAS is on demand. */
function CasCheck({ model }: { model?: string | null }) {
  const tutor = useTutorName();
  return (
    <details className="group mt-2 text-xs text-[var(--text-secondary)]">
      <summary
        className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg pr-2 hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden"
        title={model ? `Modell: ${model}` : undefined}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
        Utregningene er sjekket med CAS
        <span className="text-[var(--text-tertiary)] group-open:hidden" aria-hidden="true">
          · Hva er det?
        </span>
      </summary>
      <p className="mt-1 max-w-prose leading-relaxed">
        CAS er et dataprogram som regner eksakt, slik som CAS i GeoGebra. {tutor} brukte det til å kontrollregne
        tallene og uttrykkene i dette svaret. Forklaringen kan likevel ha feil, så si fra hvis noe virker rart.
      </p>
    </details>
  );
}

/** The student's photo: small in the bubble, full size when tapped, so they can check that it is readable. */
function UploadedImage({ src }: { src: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="mb-2 block cursor-zoom-in rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        aria-label="Vis bildet i full størrelse"
      >
        <Image src={src} alt="Opplastet bilde" width={480} height={480} unoptimized className="h-auto max-h-60 w-auto rounded-2xl" />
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
            className="min-h-11 rounded-full bg-white/90 px-4 text-sm font-medium text-[var(--text-primary)]"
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
