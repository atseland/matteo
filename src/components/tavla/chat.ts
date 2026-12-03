"use client";

import { createContext } from "react";
import type { StepSummary } from "@/lib/board/server/history";
import type { ChatUIMessage } from "@/lib/chat-types";

/**
 * What the chat needs from the board v2's player: which board step has been shown (`played`), and what each step said
 * (`steps`, by version, with the message it belongs to): an answer's sentences come as their steps are shown, and the
 * maths in each takes the colours of its own step's roles. Null without the board v2.
 */
export type TavlaChat = { latestId: string | null; played: number; steps: ReadonlyMap<number, StepSummary> };

export const TavlaChatContext = createContext<TavlaChat | null>(null);

/**
 * Whether the list of messages is out of sight (a phone, with the captions under the board): it stays in the page, and
 * shows the newest answer when it comes back into view.
 */
export const ConversationHiddenContext = createContext(false);

type Said = Pick<StepSummary, "version" | "si" | "colours">;

/**
 * The steps of one answer: those streamed with it (live), or those stored with it (after a reload). The newest answer,
 * between its stored copy arriving and the board telling which message its steps went with, has the steps not yet
 * tied to any message.
 */
export function stepsOf(message: ChatUIMessage, tavla: TavlaChat): Said[] {
  const live = message.parts.flatMap((p) => (p.type === "data-tavle" ? [p.data] : []));
  if (live.length) return live;
  const all = [...tavla.steps.values()];
  const stored = all.filter((s) => s.messageId === message.id);
  if (stored.length || message.id !== tavla.latestId) return stored;
  return all.filter((s) => s.messageId === null);
}
