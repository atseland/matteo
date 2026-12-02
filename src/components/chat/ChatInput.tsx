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
  imagePreviewUrl: string | null;
  uploading?: boolean;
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
  ref?: Ref<ChatInputHandle>;
};

export function ChatInput({
  onSend,
  onStop,
  onImageSelect,
  onImageClear,
  onImageError,
  imagePreviewUrl,
  uploading,
  uploadError,
  disabled,
  answering,
  sendBlocked,
  pointer,
  onPointerClear,
  ref,
}: Props) {
  const tutor = useTutorName();
  const [input, setInput] = useState("");
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const coarse = useCoarsePointer();

  useImperativeHandle(ref, () => ({ restore: (text) => setInput(text) }), []);

  // On a laptop, a new or opened conversation is ready to type in. Not on a phone, where it would pop up the keyboard.
  useEffect(() => {
    if (!window.matchMedia(COARSE).matches) textareaRef.current?.focus();
  }, []);

  // Pointing at something starts a question about it.
  useEffect(() => {
    if (pointer) textareaRef.current?.focus();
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
      ? "Venter på at bildet lastes opp."
      : empty
        ? "Skriv en melding eller legg ved et bilde."
        : undefined;

  function handleSubmit() {
    if (!canSend) return;
    onSend(trimmed);
    setInput("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // On a touch screen, Enter makes a new line and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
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
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--text-secondary)] text-white shadow-sm transition-colors group-hover:bg-[var(--text-primary)]">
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
        <p className="mb-2 text-xs" style={{ color: "var(--text-tertiary)" }}>
          Laster opp bilde...
        </p>
      )}

      {uploadError && (
        <p role="alert" className="mb-2 text-xs" style={{ color: "var(--error)" }}>
          {uploadError}
        </p>
      )}

      {/* Input container */}
      <div
        className="flex items-end gap-1 rounded-3xl border px-2 py-1.5 transition-shadow sm:px-3 sm:py-2"
        style={{
          borderColor: focused ? "var(--border-hover)" : "var(--border)",
          boxShadow: focused ? "var(--shadow-input-focus)" : "var(--shadow-input)",
          background: "var(--surface)",
        }}
      >
        {/* Attach image button */}
        <ImageUpload
          onFileSelect={onImageSelect}
          onError={(error) => onImageError(error.message)}
          disabled={disabled || uploading}
        />

        {/* Textarea. 16px: iOS zooms in on inputs with smaller text. */}
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            pointer
              ? "Hva lurer du på her?"
              : imagePreviewUrl
                ? "Hva vil du ha hjelp med?"
                : "Skriv et mattespørsmål..."
          }
          disabled={disabled}
          aria-label="Melding"
          aria-describedby={trimmed.length > COUNTER_FROM ? "chat-input-count" : undefined}
          enterKeyHint={coarse ? "enter" : "send"}
          rows={1}
          className="textarea-clean min-h-[24px] flex-1 self-center py-1.5 text-[16px] leading-relaxed"
          style={{ color: "var(--text-primary)" }}
        />

        {answering ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stopp svaret"
            title="Stopp svaret"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all pointer-coarse:h-11 pointer-coarse:w-11 sm:mb-0.5"
            style={{ background: "var(--text-primary)", color: "var(--surface)" }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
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
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all pointer-coarse:h-11 pointer-coarse:w-11 sm:mb-0.5"
            style={{
              background: canSend ? "var(--text-primary)" : "var(--surface-tertiary)",
              color: canSend ? "var(--surface)" : "var(--text-tertiary)",
              cursor: canSend ? "pointer" : "default",
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
        )}
      </div>

      {trimmed.length > COUNTER_FROM && (
        <p
          id="chat-input-count"
          className="mt-1.5 text-right text-xs tabular-nums"
          style={{ color: tooLong ? "var(--error)" : "var(--text-secondary)" }}
        >
          {tooLong && "For lang melding. "}
          {trimmed.length.toLocaleString("nb-NO")} / {MAX_MESSAGE_LENGTH.toLocaleString("nb-NO")} tegn
        </p>
      )}

      {/* Disclaimer */}
      <p className="mt-2 text-center text-[11px]" style={{ color: "var(--text-tertiary)" }}>
        {tutor} kan gjøre feil. Dobbeltsjekk viktige svar.
      </p>
    </div>
  );
}
