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
  }
>;

/** Error body returned when the user has not connected an AI provider. */
export const AI_NOT_CONNECTED = "ai_not_connected";
