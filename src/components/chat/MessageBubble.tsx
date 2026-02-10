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

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[90%] rounded-lg px-3 py-2 sm:max-w-[80%] sm:px-4 sm:py-3 ${
          isUser ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-900"
        }`}
      >
        {isUser ? (
          <>
            {imageUrl && (
              <img
                src={imageUrl}
                alt="Opplastet bilde"
                className="mb-2 max-h-48 rounded"
              />
            )}
            <p className="whitespace-pre-wrap">{content}</p>
          </>
        ) : (
          <>
            <MarkdownRenderer content={content} />
            <SourceReferences sources={sources ?? []} />
          </>
        )}
      </div>
    </div>
  );
}
