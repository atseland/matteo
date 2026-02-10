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

  return (
    <div className="border-t bg-white p-2 sm:p-4">
      {imagePreviewUrl && (
        <div className="mb-2 flex items-start gap-2">
          <img
            src={imagePreviewUrl}
            alt="Opplastet bilde"
            className="h-20 w-20 rounded border object-cover"
          />
          <button
            type="button"
            onClick={onImageClear}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            title="Fjern bilde"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}
      {uploading && (
        <p className="mb-2 text-sm text-gray-500">Laster opp bilde...</p>
      )}
      {uploadError && (
        <p className="mb-2 text-sm text-red-500">{uploadError}</p>
      )}
      <div className="flex gap-2">
        <ImageUpload
          onFileSelect={(file) => {
            setUploadError(null);
            onImageSelect(file);
          }}
          onError={handleImageError}
          disabled={disabled || uploading}
        />
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
          placeholder={
            imagePreviewUrl
              ? "Beskriv hva du trenger hjelp med..."
              : "Skriv et mattespørsmål..."
          }
          disabled={disabled}
          rows={1}
          className="flex-1 resize-none rounded border px-3 py-2 focus:border-blue-500 focus:outline-none disabled:opacity-50"
        />
        <button
          onClick={handleSubmit}
          disabled={disabled || uploading || (!input.trim() && !imagePreviewUrl)}
          className="min-h-[44px] min-w-[44px] rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-700 disabled:opacity-50 sm:px-4"
        >
          Send
        </button>
      </div>
    </div>
  );
}
