/**
 * What the phone shows under the board instead of the whole conversation, as pure functions: the newest exchange
 * (what the student sent last, and the answer to it), the sentences of the step being played, and how many messages
 * the history holds.
 */
import { MARKER } from "@/lib/ui-types";
import type { ChatUIMessage } from "@/lib/chat-types";
import { shownChunks, type Chunk } from "./timeline";

const hasText = (m: ChatUIMessage) => m.parts.some((p) => p.type === "text" && p.text);

/** The student's last message and the tutor's answer to it (null while it hasn't started). */
export function exchangeOf(messages: readonly ChatUIMessage[]): { asked: ChatUIMessage | null; answer: ChatUIMessage | null } {
  const at = messages.findLastIndex((m) => m.role === "user");
  const answer = messages.slice(at + 1).findLast((m) => m.role === "assistant" && hasText(m)) ?? null;
  return { asked: at < 0 ? null : messages[at], answer };
}

/** The messages the history shows. */
export const historyCount = (messages: readonly ChatUIMessage[]) => messages.filter((m) => m.role === "user" || hasText(m)).length;

export type Caption = {
  /** The pieces of the answer under the board now, in words: their graphs and videos are in `media`. */
  current: Chunk[];
  /**
   * The graphs and videos of everything shown so far, as their markers. They stand in one place under the sentences
   * from the moment they come, so a video that is playing isn't made anew when the board moves on.
   */
  media: string[];
  /** Nothing said so far goes with a step: the answer is shown as it is, not cut to a caption's height. */
  free: boolean;
  /** The first step's caption, which still has what was said before it (it gets more room). */
  lead: boolean;
};

const isMedia = (m: RegExpMatchArray) => m[1] !== "tavle";

const mediaIn = (chunks: readonly Chunk[]) => [...new Set(chunks.flatMap((c) => [...c.text.matchAll(MARKER)].filter(isMedia).map((m) => m[0])))];

const wordsOf = (chunk: Chunk): Chunk => ({ ...chunk, text: chunk.text.replace(MARKER, (marker, kind) => (kind === "tavle" ? marker : "")).trim() });

/**
 * The sentences of the step being played: the newest piece shown and those of the same step. What the tutor said
 * before the first step (the direct answer to the student) stays with it, so it isn't gone before it can be read.
 */
export function captionOf(chunks: readonly Chunk[], played: number): Caption {
  const shown = shownChunks(chunks, played).filter((c) => c.text.trim());
  const media = mediaIn(shown);
  const version = shown.at(-1)?.version ?? null;
  const words = (from: number) => shown.slice(from).map(wordsOf).filter((c) => c.text);
  if (version === null) return { current: words(0), media, free: true, lead: false };
  const first = shown.findIndex((c) => c.version !== null);
  const isFirst = shown[first].version === version;
  const from = isFirst ? 0 : shown.findIndex((c) => c.version === version);
  const current = words(from);
  // The lead: the first step's caption with what was said before it, whether that came before the step or waited for
  // the board and goes with the step.
  const sentences = current.flatMap((c) => c.text.split(/\n{2,}/).filter((t) => t.trim())).length;
  return { current, media, free: false, lead: isFirst && sentences > 1 };
}
