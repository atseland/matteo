"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useParams } from "next/navigation";
import { useEffect, useState, useMemo, useRef } from "react";
import { MessageList } from "@/components/chat/MessageList";
import { ChatInput } from "@/components/chat/ChatInput";

type DbMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: {
    id: string;
    chapter: string;
    topic: string;
    content_type: string;
  }[];
};

export default function ChatConversationPage() {
  const { id: conversationId } = useParams<{ id: string }>();
  const [dbMessages, setDbMessages] = useState<DbMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const initializedRef = useRef(false);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: { conversationId },
      }),
    [conversationId]
  );

  const { messages, sendMessage, setMessages, status } = useChat({
    transport,
  });

  // Load existing messages from DB
  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/conversations/${conversationId}/messages`);
      if (res.ok) {
        const data: DbMessage[] = await res.json();
        setDbMessages(data);
      }
      setLoaded(true);
    }
    load();
  }, [conversationId]);

  // Set initial messages once loaded
  useEffect(() => {
    if (loaded && !initializedRef.current && dbMessages.length > 0) {
      initializedRef.current = true;
      setMessages(
        dbMessages.map((m) => ({
          id: m.id,
          role: m.role as "user" | "assistant",
          parts: [{ type: "text" as const, text: m.content }],
        }))
      );
    }
  }, [loaded, dbMessages, setMessages]);

  // Map UIMessages to display format
  const displayMessages = messages.map((m) => {
    const dbMsg = dbMessages.find((dm) => dm.id === m.id);
    const text = m.parts
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");

    return {
      id: m.id,
      role: m.role as "user" | "assistant",
      content: text,
      sources: dbMsg?.sources,
    };
  });

  const isStreaming = status === "streaming" || status === "submitted";

  if (!loaded) {
    return (
      <div className="flex h-screen items-center justify-center">
        <p className="text-gray-400">Laster samtale...</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <MessageList messages={displayMessages} />
      <ChatInput
        onSend={(text) => sendMessage({ text })}
        disabled={isStreaming}
      />
    </div>
  );
}
