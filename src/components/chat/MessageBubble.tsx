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
};

export function MessageBubble({ role, content, sources }: Props) {
  const isUser = role === "user";

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[80%] rounded-lg px-4 py-3 ${
          isUser ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-900"
        }`}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap">{content}</p>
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
