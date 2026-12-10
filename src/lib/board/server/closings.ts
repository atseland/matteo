/**
 * How the tutor closed earlier tasks in the conversation: its answer after a gap answer that finished a task. A new
 * task finished the same way would close with the same rule in words (smoke 4: E1 closed two tasks with the identical
 * sentence), so the turn that closes the next one is told, and the extension doesn't say such a sentence again.
 */
import type { StoredMessage } from "@/lib/repo/conversations";

export function earlierClosings(messages: readonly Pick<StoredMessage, "role" | "content" | "ui">[], limit = 3): string[] {
  const out: string[] = [];
  for (const [i, m] of messages.entries()) {
    const reply = messages[i + 1];
    if (m.role !== "user" || reply?.role !== "assistant") continue;
    if (!m.ui.some((u) => u.kind === "luke" && u.closed === true)) continue;
    // Markers of figures and boards ([[…]]) are not words the student read.
    const text = reply.content.replace(/\[\[[^\]]*\]\]/g, "").trim();
    if (text) out.push(text);
  }
  return out.slice(-limit);
}

/** What the tutor is told when it closes a task after others it has closed. */
export function closingsNote(closings: readonly string[]): string | null {
  if (!closings.length) return null;
  return `[Koden] Tidligere oppgaver ble avsluttet med: ${closings.map((c) => `«${c}»`).join(", ")}. Ikke gjenta en av dem; si regelen med andre ord eller hva som var nytt nå.`;
}
