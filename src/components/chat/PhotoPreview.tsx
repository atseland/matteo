"use client";

import Image from "next/image";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Opened = { src: string; opener: HTMLElement };

const PreviewContext = createContext<((opened: Opened) => void) | null>(null);

const inView = (el: HTMLElement) => el.isConnected && !el.closest("[hidden]") && (el.checkVisibility?.() ?? true);

/**
 * Where focus goes when a preview closes: the thumbnail it was opened from; if that has gone out of sight meanwhile,
 * another one of the same photo, or the control that stands in for the list it was in ([data-focus-home]).
 */
function focusInView({ src, opener }: Opened) {
  const same = [...document.querySelectorAll<HTMLElement>("[data-photo]")].filter((el) => el.dataset.photo === src);
  const homes = document.querySelectorAll<HTMLElement>("[data-focus-home]");
  [opener, ...same, ...homes].find(inView)?.focus();
}

/**
 * The full-size photo of the page. It lives here and in the document's body, not by its thumbnail: an open modal in a
 * part of the page that gets hidden (the messages, when the board takes a phone's screen) would vanish and leave the
 * rest of the page inert.
 */
export function PhotoPreviewProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  return (
    <PreviewContext.Provider value={setOpened}>
      {children}
      {opened &&
        createPortal(
          <Preview
            src={opened.src}
            onClose={() => {
              setOpened(null);
              focusInView(opened);
            }}
          />,
          document.body
        )}
    </PreviewContext.Provider>
  );
}

function Preview({ src, onClose }: { src: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []);
  return (
    <dialog
      ref={dialog}
      aria-label="Opplastet bilde"
      onClose={onClose}
      // A click on the backdrop (the dialog itself, outside the image) closes it.
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className="m-auto max-h-none max-w-none bg-transparent p-0 backdrop:bg-black/80"
    >
      <div className="flex flex-col items-end gap-2 p-2">
        <button type="button" onClick={close} className="min-h-11 rounded-full bg-[var(--surface)] px-4 text-sm font-medium text-[var(--text-primary)]">
          Lukk
        </button>
        <Image src={src} alt="Opplastet bilde" width={2000} height={2000} unoptimized className="h-auto max-h-[85dvh] w-auto max-w-[95vw] rounded-lg object-contain" />
      </div>
    </dialog>
  );
}

/** The student's photo: small in the bubble (`small`: a thumbnail), full size when tapped, to check it is readable. */
export function UploadedPhoto({ src, small }: { src: string; small?: boolean }) {
  const open = useContext(PreviewContext);
  // Outside a page that holds the previews, the photo holds its own.
  if (!open) {
    return (
      <PhotoPreviewProvider>
        <UploadedPhoto src={src} small={small} />
      </PhotoPreviewProvider>
    );
  }
  return (
    <button
      type="button"
      data-photo={src}
      onClick={(e) => open({ src, opener: e.currentTarget })}
      // --radius-lg is 24 px in this theme: it would make the thumbnail a circle.
      className={
        small
          ? "block size-11 shrink-0 cursor-zoom-in overflow-hidden rounded-[8px] border border-[var(--border-hover)] bg-[var(--surface)]"
          : "mb-2 block cursor-zoom-in rounded-2xl"
      }
      aria-label="Vis bildet i full størrelse"
    >
      <Image src={src} alt="Opplastet bilde" width={480} height={480} unoptimized className={small ? "size-full object-contain" : "h-auto max-h-60 w-auto rounded-2xl"} />
    </button>
  );
}
