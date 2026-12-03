import type { Conversation, StoredMessage } from "@/lib/repo/conversations";
import type { ChatUIMessage, DemoLimitInfo, LoadedConversation } from "@/lib/chat-types";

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
    if (item.kind === "luke") parts.push({ type: "data-luke", data: item });
    if (item.kind === "peking") parts.push({ type: "data-peking", data: item });
  }
  parts.push({ type: "text", text: message.content });
  for (const item of message.ui ?? []) {
    if (item.kind === "figure") parts.push({ type: "data-figure", id: item.id, data: item });
    if (item.kind === "video") parts.push({ type: "data-video", id: item.id, data: item });
    if (item.kind === "board") parts.push({ type: "data-board", id: item.id, data: item });
    if (item.kind === "setninger") parts.push({ type: "data-setninger", id: "setninger", data: item.segments });
    if (item.kind === "ovelse") parts.push({ type: "data-ovelse", id: "ovelse", data: item });
  }
  if (message.sources.length > 0) parts.push({ type: "data-sources", data: message.sources });
  if (message.model) parts.push({ type: "data-model", data: message.model });
  if (message.cas_calls > 0) parts.push({ type: "data-cas", data: message.cas_calls });
  return { id: message.id, role: message.role, parts };
}

/**
 * Merge conversations the sidebar has with a page just fetched, by id: the fetched row wins (it is the newer copy of
 * that conversation), nothing appears twice, and the result is newest first like the server's list.
 */
export function mergeConversations(existing: Conversation[], fetched: Conversation[]): Conversation[] {
  const byId = new Map<string, Conversation>();
  for (const c of existing) byId.set(c.id, c);
  for (const c of fetched) byId.set(c.id, c);
  return [...byId.values()].sort(
    (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

/**
 * Put the newest page of messages (as polling fetches it) into what is on screen, by id: older pages the student has
 * already loaded stay. `keptOlder` is false when the page replaced everything (nothing on screen was older than its
 * first message, or the page has moved past what was on screen).
 */
export function mergeNewest(
  current: ChatUIMessage[],
  newest: ChatUIMessage[]
): { messages: ChatUIMessage[]; keptOlder: boolean } {
  const first = newest[0];
  const at = first ? current.findIndex((m) => m.id === first.id) : -1;
  if (at <= 0) return { messages: newest, keptOlder: false };
  return { messages: [...current.slice(0, at), ...newest], keptOlder: true };
}

/**
 * A page of messages older than `beforeId` (the oldest message on screen), oldest first, or null if the fetch failed.
 * The conversation itself comes with the newest messages and `hasMore`.
 */
export async function loadOlderMessages(
  conversationId: string,
  beforeId: string
): Promise<{ messages: ChatUIMessage[]; hasMore: boolean; steps?: LoadedConversation<StoredMessage>["steps"] } | null> {
  const res = await fetch(`/api/conversations/${conversationId}/messages?before=${encodeURIComponent(beforeId)}`, {
    cache: "no-store",
  }).catch(() => null);
  if (!res?.ok) return null;
  const body: LoadedConversation<StoredMessage> = await res.json();
  return { messages: body.messages.map(toUIMessage), hasMore: body.hasMore, steps: body.steps };
}

/** Parse an error from useChat. HTTP errors carry the JSON body as the message. */
export function parseChatError(error: Error): { message: string; code?: string; demo?: DemoLimitInfo } {
  try {
    const body = JSON.parse(error.message);
    if (typeof body?.error === "string") return { message: body.error, code: body.code, demo: body.demo };
  } catch {
    // Stream errors are plain text already.
  }
  return { message: error.message || "Noe gikk galt. Prøv igjen." };
}
