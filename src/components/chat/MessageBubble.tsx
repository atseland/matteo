"use client";

import Image from "next/image";
import type { ChatUIMessage } from "@/lib/chat-types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { SourceReferences } from "./SourceReferences";

export function MessageBubble({ message }: { message: ChatUIMessage }) {
  const text = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("");
  const imageId = message.parts.find((p) => p.type === "data-image")?.data;
  const sources = message.parts.find((p) => p.type === "data-sources")?.data ?? [];
  const model = message.parts.find((p) => p.type === "data-model")?.data;
  const casCalls = message.parts.find((p) => p.type === "data-cas")?.data ?? 0;

  if (message.role === "user") {
    return (
      <div className="flex justify-end animate-fade-in">
        <div className="max-w-[85%] rounded-3xl bg-[var(--surface-secondary)] px-5 py-3 sm:max-w-[70%]">
          {imageId && (
            <Image
              src={`/api/images/${imageId}`}
              alt="Opplastet bilde"
              width={480}
              height={480}
              unoptimized
              className="mb-2 h-auto max-h-60 w-auto rounded-2xl"
            />
          )}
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
    <div className="flex justify-start animate-fade-in">
      <div className="max-w-full py-1">
        <MarkdownRenderer content={text} />
        <SourceReferences sources={sources} />
        {(model || casCalls > 0) && (
          <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
            {[casCalls > 0 && "Kontrollregnet med CAS", model].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}
