"use client";

import { useEffect, useRef } from "react";
import { LoadingDots } from "@/components/ui/LoadingDots";
import type { ChatUIMessage } from "@/lib/chat-types";
import { MessageBubble } from "./MessageBubble";

type Props = {
  messages: ChatUIMessage[];
  isStreaming?: boolean;
};

export function MessageList({ messages, isStreaming }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const last = messages.at(-1);
  const waitingForAnswer =
    isStreaming && (last?.role === "user" || !last?.parts.some((p) => p.type === "text"));

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
        {waitingForAnswer && (
          <div className="flex justify-start">
            <LoadingDots />
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
