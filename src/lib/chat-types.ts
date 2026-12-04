import type { UIMessage } from "ai";
import type { MessageSource } from "@/lib/repo/conversations";
import type { WaitStatus } from "@/lib/wait-steps";
import type { BoardStep } from "@/lib/board/stream";
import type { StepSummary } from "@/lib/board/server/history";
import type { Board, BoardPointingUi, Figure, GapAnswerUi, Highlight, Pointer, PracticeChoice, PracticeOfferUi, Sentence, Video } from "@/lib/ui-types";
import type { Phrase } from "@/lib/board/pointing/describe";
import type { Tavlepeking } from "@/lib/board/pointing/schema";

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
    /** What the tutor wrote on the board; shown beside the conversation, and mentioned where its [[tavle:id]] marker is. */
    board: Board;
    /** Something the tutor points at on the page. Transient: it lights up, and isn't kept. */
    pek: Highlight;
    /** What the student pointed at when asking (on the board v2: a Tavlepeking, resolved on the server). */
    pointer: Pointer | Tavlepeking;
    /** The steps of the answer being made, while the student waits (src/lib/wait-steps.ts). Transient. */
    status: WaitStatus;
    /**
     * A step on the board v2 (TAVLE_V2=1) that code accepted: the tutor's sentence and the changes to the board
     * (src/lib/board/stream.ts). Stored in board_steps, not in the message.
     */
    tavle: BoardStep;
    /**
     * The student's answer in a gap on the board v2: sent as `{ gap, answer, key, version, step, source, lhs, text }`
     * (the board's version the page showed and the id of the step that made it, the gap's line as the answer was read
     * into it, and the message as written), stored and shown as GapAnswerUi.
     */
    luke: GapAnswerUi | { gap: string; answer: string; key: string; version: number; step: string | null; source?: string; lhs?: string | null; text: string };
    /**
     * How code graded the student's answer in a gap, first in the stream (null: not graded, it went to the tutor as a
     * message). Transient: the stored message has it in its ui.
     */
    vurdert: GapAnswerUi | null;
    /** Where each sentence of an answer beside the board v2 starts, and the step it goes with (SentencesUi). */
    setninger: Sentence[];
    /** What the student pointed at on the board v2: «Peker på …» in their message (sent: only `phrase` and `paths`). */
    peking: BoardPointingUi | { phrase: Phrase; paths: string[] };
    /** What the student pointed at, as the server found it on the stored board: lit at once. Transient. */
    tavlepek: string[];
    /** The student approves the reading of a photo on the board v2, as corrected: sent, never stored as a part. */
    avlesning: { field: string; reading: string; lines: string[] };
    /** After a finished task on the board v2: «Prøv en lignende» (and «Litt vanskeligere»), with the tutor's answer. */
    ovelse: PracticeOfferUi;
    /** The student takes the offer named by `offer`: sent, never stored as a part (the message keeps PracticeTaskUi). */
    oving: { choice: PracticeChoice; offer: string };
  }
>;

/** Longest message a student can send, checked in the input and on the server. */
export const MAX_MESSAGE_LENGTH = 5000;

/**
 * A conversation as the chat page loads it (GET /api/conversations/[id]/messages): the newest messages, oldest first.
 * `?before=<message id>` returns the page of older ones.
 */
export type LoadedConversation<M> = {
  title: string;
  /**
   * The tutor is writing an answer: an unexpired reservation is held on the conversation (see reserveAnswer). It is
   * released when the turn ends however it ends (answer, failure, stop), and runs out if the server went away.
   */
  answering: boolean;
  /** There are older messages than these. */
  hasMore: boolean;
  /** The board v2 is on (TAVLE_V2=1): the page lays out the canvas and plays its steps instead of the old board. */
  board?: boolean;
  /** With the board v2: what the board steps of these messages said (their sentences' colours, by step version). */
  steps?: StepSummary[];
  messages: M[];
};

/** Error body returned when the user has not connected an AI provider. */
export const AI_NOT_CONNECTED = "ai_not_connected";
/** Error code: today's demo answers are used up; the body says which limit (`demo`, a DemoLimitInfo). */
export const DEMO_USED_UP = "demo_used_up";
/** Which of the demo's daily limits turned a question down (see takeDemoAnswer), and the student's own daily number. */
export type DemoLimitInfo = { scope: "student" | "guests" | "everyone"; limit: number; guest: boolean };
/** Error code: this photo is already in the conversation, so the message is a repeat of one that arrived. */
export const ALREADY_SENT = "already_sent";
