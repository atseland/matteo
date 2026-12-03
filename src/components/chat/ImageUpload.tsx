"use client";

import { useRef } from "react";
import { prepareImage } from "@/lib/client/prepare-image";
import { ALLOWED_IMAGE_TYPES, HEIC_TYPES, validateImageFile, type ImageValidationError } from "@/lib/images";

type Props = {
  onFileSelect: (file: File) => void;
  onError: (error: ImageValidationError) => void;
  disabled?: boolean;
  /** Shrink the photo in the browser first (longest side 1600 px, JPEG) and take HEIC: the board v2's photo flow. */
  prepare?: boolean;
};

export function ImageUpload({ onFileSelect, onError, disabled, prepare = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    // Reset input so same file can be selected again
    if (inputRef.current) {
      inputRef.current.value = "";
    }
    if (!chosen) return;

    const file = prepare ? await prepareImage(chosen) : chosen;
    const error = validateImageFile(file, { heic: prepare });
    if (error) {
      onError(error);
    } else {
      onFileSelect(file);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={[...ALLOWED_IMAGE_TYPES, ...(prepare ? [...HEIC_TYPES, ".heic", ".heif"] : [])].join(",")}
        onChange={handleChange}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-tertiary)] disabled:opacity-40"
        title="Legg ved bilde"
        aria-label="Legg ved bilde"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </>
  );
}
