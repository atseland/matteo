import type { Conversation, StoredMessage } from "@/lib/repo/conversations";
import type { ChatUIMessage } from "@/lib/chat-types";

/** Fired when the conversation list may have changed (new chat, new title, deletion). */
export const CONVERSATIONS_CHANGED = "conversations:changed";

export function notifyConversationsChanged() {
  window.dispatchEvent(new Event(CONVERSATIONS_CHANGED));
}

export async function createConversation(): Promise<Conversation | null> {
  const res = await fetch("/api/conversations", { method: "POST" });
  if (!res.ok) return null;
  notifyConversationsChanged();
  return res.json();
}

/** Turn a stored message into the shape useChat works with. */
export function toUIMessage(message: StoredMessage): ChatUIMessage {
  const parts: ChatUIMessage["parts"] = [];
  if (message.image_id) parts.push({ type: "data-image", data: message.image_id });
  for (const item of message.ui ?? []) {
    if (item.kind === "pointer") parts.push({ type: "data-pointer", data: item });
  }
  parts.push({ type: "text", text: message.content });
  for (const item of message.ui ?? []) {
    if (item.kind === "figure") parts.push({ type: "data-figure", id: item.id, data: item });
    if (item.kind === "video") parts.push({ type: "data-video", id: item.id, data: item });
  }
  if (message.sources.length > 0) parts.push({ type: "data-sources", data: message.sources });
  if (message.model) parts.push({ type: "data-model", data: message.model });
  if (message.cas_calls > 0) parts.push({ type: "data-cas", data: message.cas_calls });
  return { id: message.id, role: message.role, parts };
}

/** Parse an error from useChat. HTTP errors carry the JSON body as the message. */
export function parseChatError(error: Error): { message: string; code?: string } {
  try {
    const body = JSON.parse(error.message);
    if (typeof body?.error === "string") return { message: body.error, code: body.code };
  } catch {
    // Stream errors are plain text already.
  }
  return { message: error.message || "Noe gikk galt. Prøv igjen." };
}
