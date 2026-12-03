/**
 * What the student types as an answer, read the same way wherever it is typed (in a gap on the board, or in the chat
 * for the task's answer gap): CAS syntax (x^2, sqrt, *), and what a keyboard or a phone offers (x², 0,8).
 */
import type { BoardView } from "./content";

const SUPERSCRIPTS: Record<string, string> = { "²": "^2", "³": "^3" };

/** The student's text as the expression that is previewed, sent and checked. */
export function gapExpression(typed: string): string {
  const text = typed.trim().replace(/[²³]/g, (c) => SUPERSCRIPTS[c]);
  // A decimal comma: only when the whole answer is one number, since a comma also separates arguments.
  return /^[-−]?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
}

/**
 * The key of the one open gap the page shows, sent with a message typed in the chat: the server takes the message as
 * the answer in that gap only when it is still the open one (the board may have moved on from the other device).
 */
export function shownGapKey(view: BoardView): string | undefined {
  const open = view.fields.flatMap((f) => ("lines" in f ? f.lines : [])).filter((l) => l.gap && l.gapKey);
  return open.length === 1 ? open[0].gapKey : undefined;
}
