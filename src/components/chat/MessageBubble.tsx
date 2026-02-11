"use client";

import { MarkdownRenderer } from "./MarkdownRenderer";
import { SourceReferences } from "./SourceReferences";

type Source = {
  id: string;
  chapter: string;
  topic: string;
  content_type: string;
};

type Props = {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  imageUrl?: string;
};

export function MessageBubble({ role, content, sources, imageUrl }: Props) {
  const isUser = role === "user";

  if (isUser) {
    return (
      <div className="flex justify-end animate-fade-in">
        <div
          className="max-w-[85%] rounded-3xl px-5 py-3 sm:max-w-[70%]"
          style={{ background: "var(--surface-secondary)" }}
        >
          {imageUrl && (
            <img
              src={imageUrl}
              alt="Opplastet bilde"
              className="mb-2 max-h-60 rounded-2xl"
            />
          )}
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed" style={{ color: "var(--text-primary)" }}>
            {content}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start animate-fade-in">
      <div className="max-w-full py-1">
        <MarkdownRenderer content={content} />
        <SourceReferences sources={sources ?? []} />
      </div>
    </div>
  );
}
