"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useParams } from "next/navigation";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { MessageList } from "@/components/chat/MessageList";
import { ChatInput } from "@/components/chat/ChatInput";
import { EmptyState } from "@/components/chat/EmptyState";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { uploadImage } from "@/lib/storage/upload";

type DbMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  image_url?: string;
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

  // Image upload state
  const [pendingImageUrl, setPendingImageUrl] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Use a ref for the transport body so we can include imageUrl dynamically
  const transportBodyRef = useRef<Record<string, unknown>>({ conversationId });
  transportBodyRef.current.conversationId = conversationId;

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: transportBodyRef.current,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- body is a mutable ref, recreate on conversationId change
    [conversationId]
  );

  const { messages, sendMessage, setMessages, status, error } = useChat({
    transport,
  });

  const [chatError, setChatError] = useState<string | null>(null);

  // Surface useChat errors as user-friendly messages
  useEffect(() => {
    if (error) {
      if (error.message.includes("429")) {
        setChatError("Du sender for mange meldinger. Vent litt og prøv igjen.");
      } else {
        setChatError("Noe gikk galt. Prøv igjen.");
      }
    }
  }, [error]);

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
      imageUrl: dbMsg?.image_url,
    };
  });

  const isStreaming = status === "streaming" || status === "submitted";

  const handleImageSelect = useCallback(async (file: File) => {
    // Show local preview immediately
    const localUrl = URL.createObjectURL(file);
    setImagePreviewUrl(localUrl);
    setUploading(true);

    // Get user ID for the upload path
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setUploading(false);
      setImagePreviewUrl(null);
      URL.revokeObjectURL(localUrl);
      return;
    }

    const result = await uploadImage(file, user.id);
    setUploading(false);

    if (result.ok) {
      setPendingImageUrl(result.url);
    } else {
      setImagePreviewUrl(null);
      URL.revokeObjectURL(localUrl);
    }
  }, []);

  const handleImageClear = useCallback(() => {
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl(null);
    setPendingImageUrl(null);
  }, [imagePreviewUrl]);

  const handleSend = useCallback(
    (text: string) => {
      // Set imageUrl in transport body before sending
      if (pendingImageUrl) {
        transportBodyRef.current.imageUrl = pendingImageUrl;
      } else {
        delete transportBodyRef.current.imageUrl;
      }

      sendMessage({ text: text || "Analyser dette matematiske arbeidet." });

      // Clear image state after initiating the request
      if (pendingImageUrl) {
        setPendingImageUrl(null);
        if (imagePreviewUrl) {
          URL.revokeObjectURL(imagePreviewUrl);
        }
        setImagePreviewUrl(null);
        // Clean up transport body after a tick (request already initiated)
        requestAnimationFrame(() => {
          delete transportBodyRef.current.imageUrl;
        });
      }
    },
    [pendingImageUrl, imagePreviewUrl, sendMessage]
  );

  if (!loaded) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p style={{ color: "var(--text-tertiary)" }}>Laster samtale...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {displayMessages.length === 0 ? (
        <EmptyState onPromptClick={(text) => handleSend(text)} />
      ) : (
        <MessageList messages={displayMessages} isStreaming={isStreaming} />
      )}
      {chatError && (
        <div className="mx-auto w-full max-w-3xl px-4 pb-2 sm:px-6">
          <ErrorMessage
            message={chatError}
            onRetry={() => setChatError(null)}
          />
        </div>
      )}
      <ChatInput
        onSend={handleSend}
        onImageSelect={handleImageSelect}
        onImageClear={handleImageClear}
        imagePreviewUrl={imagePreviewUrl}
        uploading={uploading}
        disabled={isStreaming}
      />
    </div>
  );
}
