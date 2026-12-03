/**
 * A photo sent from the phone's camera page, and noticing it on the laptop. It goes the same way as a photo from the
 * chat input (upload, then a message to /api/chat), so quotas, limits and the tutor's answer work as usual.
 */
// The answer's stream is validated with Zod, which must not probe for eval under the page's CSP.
import "./zod-config";
import { DefaultChatTransport, generateId } from "ai";
import type { ChatUIMessage, LoadedConversation } from "@/lib/chat-types";
import type { StoredMessage } from "@/lib/repo/conversations";
import { parseChatError } from "./conversations";

/** The ids of the photos in the student's messages. Server ids of images stay the same when message ids don't. */
export function photoIds(messages: ChatUIMessage[]): string[] {
  return messages.flatMap((m) =>
    m.role === "user" ? m.parts.flatMap((p) => (p.type === "data-image" ? [p.data] : [])) : []
  );
}

/** Whether a photo has come into the conversation that wasn't among `known`. */
export function hasNewPhoto(known: ReadonlySet<string>, messages: ChatUIMessage[]): boolean {
  return photoIds(messages).some((id) => !known.has(id));
}

/** Upload a photo; the id goes into the message. */
export async function uploadImage(file: File): Promise<{ id: string } | { error: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/images", { method: "POST", body: form }).catch(() => null);
  const body = await res?.json().catch(() => null);
  if (res?.ok && typeof body?.id === "string") return { id: body.id };
  return { error: body?.error ?? "Opplastingen feilet. Sjekk nettet og prøv igjen." };
}

export type SendOutcome =
  /** The message is saved. `answer` resolves when the answer ends: what went wrong with it, or null. */
  | { sent: true; answer: Promise<string | null> }
  | { sent: false; error: string; status?: number };

async function isSaved(conversationId: string, imageId: string): Promise<boolean> {
  const res = await fetch(`/api/conversations/${conversationId}/messages?limit=5`, { cache: "no-store" }).catch(
    () => null
  );
  if (!res?.ok) return false;
  const body: LoadedConversation<StoredMessage> = await res.json();
  return body.messages.some((m) => m.image_id === imageId);
}

/** Read the answer's stream to its end; the answer itself is shown where the conversation is open. */
async function answerError(stream: ReadableStream<{ type: string; errorText?: string }>): Promise<string | null> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      if (value.type === "error") return value.errorText ?? null;
    }
  } catch {
    // The connection went (a locked phone). The answer is written and saved all the same.
    return null;
  }
}

export async function sendPhoto(conversationId: string, imageId: string, text: string): Promise<SendOutcome> {
  const transport = new DefaultChatTransport<ChatUIMessage>({
    api: "/api/chat",
    prepareSendMessagesRequest: ({ messages }) => ({ body: { conversationId, message: messages.at(-1) } }),
  });
  const parts: ChatUIMessage["parts"] = [{ type: "data-image", data: imageId }];
  if (text) parts.push({ type: "text", text });
  try {
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: conversationId,
      messageId: undefined,
      messages: [{ id: generateId(), role: "user", parts }],
      abortSignal: undefined,
    });
    return { sent: true, answer: answerError(stream) };
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode;
    // The server turned it down, and said why.
    if (typeof status === "number") return { sent: false, status, error: parseChatError(error as Error).message };
    // The connection broke. The message may have arrived all the same, and sending again would post it twice.
    if (await isSaved(conversationId, imageId)) return { sent: true, answer: Promise.resolve(null) };
    return { sent: false, error: "Fikk ikke sendt bildet. Sjekk nettet og prøv igjen." };
  }
}
