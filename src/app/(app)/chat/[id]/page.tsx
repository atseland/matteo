"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChatInput } from "@/components/chat/ChatInput";
import { highlightOnPage, PointingContext } from "@/components/chat/pointing";
import { EmptyState } from "@/components/chat/EmptyState";
import { MessageList } from "@/components/chat/MessageList";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { AI_NOT_CONNECTED, type ChatUIMessage } from "@/lib/chat-types";
import {
  notifyConversationsChanged,
  parseChatError,
  toUIMessage,
} from "@/lib/client/conversations";
import type { StoredMessage } from "@/lib/repo/conversations";
import type { Pointer } from "@/lib/ui-types";

export default function ChatConversationPage() {
  const { id } = useParams<{ id: string }>();
  const [initial, setInitial] = useState<{ id: string; messages: ChatUIMessage[] } | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/conversations/${id}/messages`)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) return setNotFound(true);
        const rows: StoredMessage[] = await res.json();
        setInitial({ id, messages: rows.map(toUIMessage) });
      })
      .catch(() => !cancelled && setNotFound(true));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (notFound) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="text-[var(--text-secondary)]">Fant ikke samtalen.</p>
        <Link href="/chat" className="text-sm text-[var(--accent)] hover:underline">
          Gå til samtalene dine
        </Link>
      </div>
    );
  }

  if (!initial || initial.id !== id) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-[var(--text-tertiary)]">Laster samtale...</p>
      </div>
    );
  }

  return <Conversation key={id} conversationId={id} initialMessages={initial.messages} />;
}

type PendingImage = { previewUrl: string; imageId: string | null; uploading: boolean };

function Conversation({
  conversationId,
  initialMessages,
}: {
  conversationId: string;
  initialMessages: ChatUIMessage[];
}) {
  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatUIMessage>({
        api: "/api/chat",
        // History lives in the database, so only the newest message is sent.
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { conversationId, message: messages.at(-1) },
        }),
      }),
    [conversationId]
  );

  const { messages, sendMessage, status, error, clearError } = useChat<ChatUIMessage>({
    id: conversationId,
    messages: initialMessages,
    transport,
    onFinish: () => notifyConversationsChanged(),
    // The tutor's pek: light up what it points at. Transient, so it isn't kept in the message.
    onData: (part) => {
      if (part.type === "data-pek") highlightOnPage(part.data);
    },
  });
  // What the student points at in an answer (a formula, a point on a graph), sent with the next question.
  const [pointer, setPointer] = useState<Pointer | null>(null);

  const [image, setImage] = useState<PendingImage | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [aiConnected, setAiConnected] = useState<boolean | null>(null);

  useEffect(() => {
    // Only a successful answer can say "not connected"; on errors, let the chat request decide.
    fetch("/api/ai")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setAiConnected(Boolean(data.selected)))
      .catch(() => {});
  }, []);

  const chatError = error ? parseChatError(error) : null;
  const needsConnection = aiConnected === false || chatError?.code === AI_NOT_CONNECTED;
  const isBusy = status === "streaming" || status === "submitted";

  const clearImage = useCallback(() => {
    setImage((current) => {
      if (current) URL.revokeObjectURL(current.previewUrl);
      return null;
    });
  }, []);

  const handleImageSelect = useCallback(async (file: File) => {
    setUploadError(null);
    const previewUrl = URL.createObjectURL(file);
    setImage({ previewUrl, imageId: null, uploading: true });

    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/images", { method: "POST", body: form }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      setUploadError(body?.error ?? "Opplastingen feilet.");
      URL.revokeObjectURL(previewUrl);
      // Only clear the preview if the user hasn't picked another image meanwhile.
      setImage((current) => (current?.previewUrl === previewUrl ? null : current));
      return;
    }
    const { id } = await res.json();
    setImage((current) =>
      current?.previewUrl === previewUrl ? { ...current, imageId: id, uploading: false } : current
    );
  }, []);

  const handleSend = useCallback(
    (text: string) => {
      clearError();
      const parts: ChatUIMessage["parts"] = [];
      if (image?.imageId) parts.push({ type: "data-image", data: image.imageId });
      if (pointer) parts.push({ type: "data-pointer", data: pointer });
      parts.push({ type: "text", text });
      void sendMessage({ parts });
      if (messages.length === 0) notifyConversationsChanged();
      clearImage();
      setPointer(null);
    },
    [image, pointer, messages.length, sendMessage, clearError, clearImage]
  );

  return (
    <PointingContext.Provider value={isBusy ? null : setPointer}>
      <div className="flex flex-1 flex-col overflow-hidden">
        {messages.length === 0 ? (
          <EmptyState onPromptClick={handleSend} needsConnection={needsConnection} />
        ) : (
          <MessageList messages={messages} isStreaming={isBusy} />
        )}

        {chatError && (
          <div className="mx-auto w-full max-w-3xl px-4 pb-2 sm:px-6">
            <ErrorMessage
              message={chatError.message}
              action={
                chatError.code === AI_NOT_CONNECTED
                  ? { label: "Koble til", href: "/settings" }
                  : { label: "Lukk", onClick: clearError }
              }
            />
          </div>
        )}

        <ChatInput
          onSend={handleSend}
          onImageSelect={handleImageSelect}
          onImageClear={clearImage}
          onImageError={setUploadError}
          imagePreviewUrl={image?.previewUrl ?? null}
          uploading={image?.uploading ?? false}
          uploadError={uploadError}
          disabled={isBusy || needsConnection}
          pointer={pointer}
          onPointerClear={() => setPointer(null)}
        />
      </div>
    </PointingContext.Provider>
  );
}
