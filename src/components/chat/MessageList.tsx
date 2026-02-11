"use client";

import { useEffect, useRef } from "react";
import { MessageBubble } from "./MessageBubble";
import { LoadingDots } from "@/components/ui/LoadingDots";

type Source = {
  id: string;
  chapter: string;
  topic: string;
  content_type: string;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  imageUrl?: string;
};

type Props = {
  messages: Message[];
  isStreaming?: boolean;
};

export function MessageList({ messages, isStreaming }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
        {messages.length === 0 && (
          <div className="flex h-full items-center justify-center py-20">
            <p style={{ color: "var(--text-tertiary)" }}>
              Still et mattespørsmål for å starte
            </p>
          </div>
        )}
        {messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            role={msg.role}
            content={msg.content}
            sources={msg.sources}
            imageUrl={msg.imageUrl}
          />
        ))}
        {isStreaming && messages.at(-1)?.role === "user" && (
          <div className="flex justify-start">
            <LoadingDots />
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
