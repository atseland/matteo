import type { UIMessage } from "ai";
import type { MessageSource } from "@/lib/repo/conversations";

/** Message type shared by the chat API stream and useChat on the client. */
export type ChatUIMessage = UIMessage<
  unknown,
  {
    /** Retrieved curriculum chunks the answer is grounded in. */
    sources: MessageSource[];
    /** Model that answered, as "provider/model-id". */
    model: string;
    /** Id of an uploaded image attached to a user message. */
    image: string;
    /** Number of CAS (Giac) calls the tutor made to check this answer. */
    cas: number;
  }
>;

/** Error body returned when the user has not connected an AI provider. */
export const AI_NOT_CONNECTED = "ai_not_connected";
