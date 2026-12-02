"use client";

import { useRef } from "react";
import { validateImageFile, type ImageValidationError } from "@/lib/images";

type Props = {
  onFileSelect: (file: File) => void;
  onError: (error: ImageValidationError) => void;
  disabled?: boolean;
};

export function ImageUpload({ onFileSelect, onError, disabled }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const error = validateImageFile(file);
    if (error) {
      onError(error);
    } else {
      onFileSelect(file);
    }

    // Reset input so same file can be selected again
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleChange}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 pointer-coarse:h-11 pointer-coarse:w-11 sm:mb-0.5"
        style={{ color: "var(--text-tertiary)" }}
        onMouseEnter={(e) => {
          if (!disabled) {
            e.currentTarget.style.background = "var(--surface-secondary)";
            e.currentTarget.style.color = "var(--text-primary)";
          }
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.color = "var(--text-tertiary)";
        }}
        title="Last opp bilde"
        aria-label="Last opp bilde"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="16" />
          <line x1="8" y1="12" x2="16" y2="12" />
        </svg>
      </button>
    </>
  );
}
