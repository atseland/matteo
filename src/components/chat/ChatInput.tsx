"use client";

import { useState, useRef, type KeyboardEvent } from "react";
import { ImageUpload } from "./ImageUpload";
import type { UploadError } from "@/lib/storage/upload";

type Props = {
  onSend: (message: string) => void;
  onImageSelect: (file: File) => void;
  onImageClear: () => void;
  imagePreviewUrl: string | null;
  uploading?: boolean;
  disabled?: boolean;
};

export function ChatInput({
  onSend,
  onImageSelect,
  onImageClear,
  imagePreviewUrl,
  uploading,
  disabled,
}: Props) {
  const [input, setInput] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSubmit() {
    const trimmed = input.trim();
    if ((!trimmed && !imagePreviewUrl) || disabled || uploading) return;
    onSend(trimmed);
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  }

  function handleInput() {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  }

  function handleImageError(error: UploadError) {
    setUploadError(error.message);
    setTimeout(() => setUploadError(null), 4000);
  }

  const canSend = (input.trim() || imagePreviewUrl) && !disabled && !uploading;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4 pt-2 sm:px-6">
      {/* Image preview */}
      {imagePreviewUrl && (
        <div className="mb-3 inline-flex items-start gap-2">
          <div className="relative">
            <img
              src={imagePreviewUrl}
              alt="Opplastet bilde"
              className="h-16 w-16 rounded-xl border object-cover"
              style={{ borderColor: "var(--border)" }}
            />
            <button
              type="button"
              onClick={onImageClear}
              className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--text-secondary)] text-white transition-colors hover:bg-[var(--text-primary)]"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {uploading && (
        <p className="mb-2 text-xs" style={{ color: "var(--text-tertiary)" }}>
          Laster opp bilde...
        </p>
      )}

      {uploadError && (
        <p className="mb-2 text-xs" style={{ color: "var(--error)" }}>
          {uploadError}
        </p>
      )}

      {/* Input container */}
      <div
        className="flex items-end gap-1 rounded-3xl border px-3 py-2 transition-shadow"
        style={{
          borderColor: focused ? "var(--border-hover)" : "var(--border)",
          boxShadow: focused ? "var(--shadow-input-focus)" : "var(--shadow-input)",
          background: "var(--surface)",
        }}
      >
        {/* Attach image button */}
        <ImageUpload
          onFileSelect={(file) => {
            setUploadError(null);
            onImageSelect(file);
          }}
          onError={handleImageError}
          disabled={disabled || uploading}
        />

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            imagePreviewUrl
              ? "Beskriv hva du trenger hjelp med..."
              : "Skriv et mattespørsmål..."
          }
          disabled={disabled}
          rows={1}
          className="textarea-clean min-h-[24px] flex-1 py-1.5 text-[15px] leading-relaxed"
          style={{ color: "var(--text-primary)" }}
        />

        {/* Send button */}
        <button
          onClick={handleSubmit}
          disabled={!canSend}
          className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all"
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
      </div>

      {/* Disclaimer */}
      <p className="mt-2 text-center text-[11px]" style={{ color: "var(--text-tertiary)" }}>
        Mattelæreren kan gjøre feil. Dobbeltsjekk viktige svar.
      </p>
    </div>
  );
}
