import type { UIMessage } from "ai";
import type { MessageSource } from "@/lib/repo/conversations";
import type { Figure, Highlight, Pointer, Video } from "@/lib/ui-types";

/** Message type shared by the chat API stream and useChat on the client. */
export type ChatUIMessage = UIMessage<
  unknown,
  {
    /** Content units the answer is grounded in. */
    sources: MessageSource[];
    /** Model that answered, as "provider/model-id". */
    model: string;
    /** Id of an uploaded image attached to a user message. */
    image: string;
    /** Number of CAS (Giac) calls the tutor made to check this answer. */
    cas: number;
    /** A graph the tutor drew; placed in the text by its [[figur:id]] marker. */
    figure: Figure;
    /** An NDLA video the tutor showed; placed by its [[video:id]] marker. */
    video: Video;
    /** Something the tutor points at on the page. Transient: it lights up, and isn't kept. */
    pek: Highlight;
    /** What the student pointed at when asking. */
    pointer: Pointer;
    /** What the tutor is doing while the student waits ("Slår opp i pensum"); "" once it writes again. Transient. */
    status: string;
  }
>;

/** Longest message a student can send, checked in the input and on the server. */
export const MAX_MESSAGE_LENGTH = 5000;

/**
 * How long after a question the tutor may still be writing its answer. An answer is written to the end on the server
 * even if the student reloads or closes the laptop; past this, a question without an answer is shown as unanswered.
 */
export const ANSWER_WINDOW_MS = 5 * 60_000;

/** A conversation as the chat page loads it (GET /api/conversations/[id]/messages). */
export type LoadedConversation<M> = {
  title: string;
  /** The tutor is still writing an answer to the last message, which is the student's. */
  answering: boolean;
  messages: M[];
};

/**
 * Whether the tutor is still answering the conversation's last message. The chat route touches the conversation when a
 * turn ends, however it ends (answer, failure, stop), so a last message from the student that is newer than the
 * conversation's updated_at has a turn running. A turn that died with its server never touches it; the window ends it.
 */
export function isAnswering(
  conversation: { updated_at: string | Date },
  last: { role: "user" | "assistant"; created_at: string | Date } | undefined,
  now = Date.now()
): boolean {
  if (last?.role !== "user") return false;
  const asked = new Date(last.created_at).getTime();
  return new Date(conversation.updated_at).getTime() < asked && now - asked < ANSWER_WINDOW_MS;
}

/** Error body returned when the user has not connected an AI provider. */
export const AI_NOT_CONNECTED = "ai_not_connected";
