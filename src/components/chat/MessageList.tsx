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
    <div className="flex-1 space-y-4 overflow-y-auto p-4">
      {messages.length === 0 && (
        <div className="flex h-full items-center justify-center text-gray-400">
          <p>Still et mattespørsmål for å starte</p>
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
          <div className="rounded-lg bg-gray-100">
            <LoadingDots />
          </div>
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
