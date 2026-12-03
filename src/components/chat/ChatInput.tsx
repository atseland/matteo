"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Image from "next/image";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type Ref,
} from "react";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat-types";
import { withRestored } from "@/lib/client/held-question";
import type { Pointer } from "@/lib/ui-types";
import { ImageUpload } from "./ImageUpload";
import { PointerChip } from "./PointerChip";

/** Show the character count from here on. */
const COUNTER_FROM = MAX_MESSAGE_LENGTH - 1000;

const COARSE = "(pointer: coarse)";

/** A touch screen: Enter makes a new line there (there is no Shift+Enter), and focusing would pop up the keyboard. */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(COARSE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(COARSE).matches,
    () => false
  );
}

export type ChatInputHandle = {
  /** Put text back in the input, e.g. a message the server turned down. */
  restore: (text: string) => void;
};

type Props = {
  onSend: (message: string) => void;
  /** Stop the answer being written. */
  onStop: () => void;
  onImageSelect: (file: File) => void;
  onImageClear: () => void;
  onImageError: (message: string) => void;
  /** Shrink photos in the browser, and make JPEG of HEIC where the browser reads it (the board v2). */
  prepareImages?: boolean;
  imagePreviewUrl: string | null;
  uploading?: boolean;
  /** What is said meanwhile, when it isn't an upload. */
  uploadingText?: string;
  uploadError?: string | null;
  /** Nothing works (no AI connected). */
  disabled?: boolean;
  /** The tutor is answering: the student can write on, but Send is Stopp. */
  answering?: boolean;
  /** Sending waits a moment (a stopped answer is being saved). */
  sendBlocked?: boolean;
  /** What the student points at in an answer, sent with the question. */
  pointer?: Pointer | null;
  onPointerClear?: () => void;
  /** The text as the student types it (board v2: the draft is sent ahead, src/lib/client/draft-prefetch.ts). */
  onDraft?: (text: string) => void;
  ref?: Ref<ChatInputHandle>;
};

export function ChatInput({
  onSend,
  onStop,
  onImageSelect,
  onImageClear,
  onImageError,
  prepareImages,
  imagePreviewUrl,
  uploading,
  uploadingText,
  uploadError,
  disabled,
  answering,
  sendBlocked,
  pointer,
  onPointerClear,
  onDraft,
  ref,
}: Props) {
  const tutor = useTutorName();
  const [input, setInput] = useState("");
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const coarse = useCoarsePointer();

  useImperativeHandle(ref, () => ({ restore: (text) => setInput((draft) => withRestored(draft, text)) }), []);

  // On a laptop, a new or opened conversation is ready to type in. Not on a phone, where it would pop up the keyboard.
  useEffect(() => {
    if (!window.matchMedia(COARSE).matches) textareaRef.current?.focus();
  }, []);

  // Pointing at something starts a question about it, unless the pointing opened a popover of quick questions (on the
  // board), which has the focus then: [data-keeps-focus] marks it.
  useEffect(() => {
    if (!pointer || document.activeElement?.closest("[data-keeps-focus]")) return;
    textareaRef.current?.focus();
  }, [pointer]);

  // Grow with the text, also when it is cleared or put back.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  const trimmed = input.trim();
  const tooLong = trimmed.length > MAX_MESSAGE_LENGTH;
  const empty = !trimmed && !imagePreviewUrl;
  const canSend = !empty && !tooLong && !disabled && !uploading && !sendBlocked && !answering;
  const whyNot = tooLong
    ? `Meldingen er for lang. Kort den ned til ${MAX_MESSAGE_LENGTH} tegn.`
    : uploading
      ? (uploadingText ?? "Venter på at bildet lastes opp.")
      : empty
        ? "Skriv en melding eller legg ved et bilde."
        : undefined;

  function handleSubmit() {
    if (!canSend) return;
    onSend(trimmed);
    setInput("");
    onDraft?.("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // On a touch screen, Enter makes a new line and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
      {/* Image preview: the whole photo, so the student can see that the work is readable and the right way up. */}
      {imagePreviewUrl && (
        <div className="mb-3 inline-flex items-start">
          <div className="relative">
            <Image
              src={imagePreviewUrl}
              alt="Valgt bilde"
              width={192}
              height={160}
              unoptimized
              className="h-auto max-h-40 w-auto max-w-48 rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)] object-contain"
            />
            <button
              type="button"
              onClick={onImageClear}
              aria-label="Fjern bilde"
              className="group absolute -top-4 -right-4 flex h-11 w-11 items-center justify-center"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--paper)] shadow-sm transition-colors group-hover:bg-[var(--text-secondary)]">
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </span>
            </button>
          </div>
        </div>
      )}

      {pointer && <PointerChip pointer={pointer} onClear={onPointerClear} />}

      {uploading && (
        <p className="mb-2 text-sm text-[var(--text-secondary)]">
          {uploadingText ?? "Laster opp bilde …"}
        </p>
      )}

      {uploadError && (
        <p role="alert" className="mb-2 text-sm text-[var(--error)]">
          {uploadError}
        </p>
      )}

      {/* Input container. Its border thickens while the student types, since the textarea has no ring of its own. */}
      <div
        className="flex items-end gap-2 rounded-[28px] border bg-[var(--surface)] p-1.5 transition-shadow sm:p-2"
        style={{
          borderColor: focused ? "var(--text-primary)" : "var(--border-hover)",
          boxShadow: focused ? "0 0 0 1px var(--text-primary), var(--shadow-input-focus)" : "var(--shadow-input)",
        }}
      >
        <ImageUpload
          onFileSelect={onImageSelect}
          onError={(error) => onImageError(error.message)}
          disabled={disabled || uploading}
          prepare={prepareImages}
        />

        {/* Textarea. 16px or more: iOS zooms in on inputs with smaller text. */}
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            onDraft?.(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            pointer
              ? "Hva lurer du på her?"
              : imagePreviewUrl
                ? "Hva vil du ha hjelp med?"
                : "Skriv et mattespørsmål…"
          }
          disabled={disabled}
          aria-label={`Melding til ${tutor}`}
          aria-describedby={trimmed.length > COUNTER_FROM ? "chat-input-count" : undefined}
          enterKeyHint={coarse ? "enter" : "send"}
          rows={1}
          className="textarea-clean min-h-11 min-w-0 flex-1 px-1 py-2.5 text-[max(16px,1rem)] leading-normal text-[var(--text-primary)]"
        />

        {answering ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stopp svaret"
            title="Stopp svaret"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--paper)] transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="2" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSend}
            aria-label="Send"
            title={whyNot}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
              canSend
                ? "cursor-pointer bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
                : "cursor-default bg-[var(--surface-tertiary)] text-[var(--text-tertiary)]"
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        )}
      </div>

      {trimmed.length > COUNTER_FROM && (
        <p
          id="chat-input-count"
          className={`mt-1.5 text-right text-sm tabular-nums ${tooLong ? "text-[var(--error)]" : "text-[var(--text-secondary)]"}`}
        >
          {tooLong && "For lang melding. "}
          {trimmed.length.toLocaleString("nb-NO")} / {MAX_MESSAGE_LENGTH.toLocaleString("nb-NO")} tegn
        </p>
      )}

      {/* Disclaimer */}
      <p className="mt-2 text-center text-sm text-[var(--text-secondary)]">
        {tutor} kan gjøre feil. Dobbeltsjekk viktige svar.
      </p>
    </div>
  );
}
